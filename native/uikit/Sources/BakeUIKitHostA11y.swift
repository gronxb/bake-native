#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeA11yTraitFlags {
  var uiAccessibilityTraits: UIAccessibilityTraits {
    var out: UIAccessibilityTraits = []
    if contains(.button) { out.insert(.button) }
    if contains(.link) { out.insert(.link) }
    if contains(.staticText) { out.insert(.staticText) }
    if contains(.header) { out.insert(.header) }
    if contains(.image) { out.insert(.image) }
    if contains(.selected) { out.insert(.selected) }
    if contains(.adjustable) { out.insert(.adjustable) }
    if contains(.updatesFrequently) { out.insert(.updatesFrequently) }
    if contains(.notEnabled) { out.insert(.notEnabled) }
    return out
  }
}

/// Inline runs use the paragraph's coordinate space so scrolling moves their frames with it.
private struct InlineElement: Decodable {
  let role: String
  let testId: String?
  let name: String?
  let rect: [CGFloat]
  let children: [InlineElement]?

  @MainActor
  func elements(in label: BakeText) -> [UIAccessibilityElement] {
    if let children, testId == nil, role == "text" || role == "generic" {
      return children.flatMap { $0.elements(in: label) }
    }
    guard rect.count == 4, rect[2] > 0, rect[3] > 0 else { return [] }
    // An image with an empty `alt` has nothing to tell.
    if role == "generic", testId == nil, name == nil { return [] }
    let element = UIAccessibilityElement(accessibilityContainer: label)
    element.accessibilityIdentifier = testId
    element.accessibilityLabel = name
    switch role {
    case "link": element.accessibilityTraits = .link
    case "button": element.accessibilityTraits = .button
    case "img": element.accessibilityTraits = .image
    default: element.accessibilityTraits = .staticText
    }
    element.accessibilityFrameInContainerSpace = CGRect(x: rect[0], y: rect[1], width: rect[2], height: rect[3])
    return [element]
  }
}

extension BakeText {
  func applyInlineAccessibility(_ json: String) {
    let tree = try? JSONDecoder().decode(InlineElement.self, from: Data(json.utf8))
    let elements = tree?.children?.flatMap { $0.elements(in: self) } ?? []
    accessibilityElements = elements.isEmpty ? nil : elements
    isAccessibilityElement = elements.isEmpty
  }
}

extension BakeUIKitHost {

  func applyA11y(view: UIView, descriptor: BakeA11yDescriptor, hint: String? = nil) {
    view.accessibilityHint = hint

    view.accessibilityIdentifier = descriptor.hostViewIdentifier(
      isControlContainer: view is BakeControlContainer
    )
    view.accessibilityElementsHidden = descriptor.accessibilityElementsHidden
    view.accessibilityViewIsModal = descriptor.accessibilityViewIsModal
    switch descriptor.containerKind {
    case .list: view.accessibilityContainerType = .list
    case .semanticGroup: view.accessibilityContainerType = .semanticGroup
    case .none:
      if view.accessibilityContainerType == .semanticGroup || view.accessibilityContainerType == .list {
        view.accessibilityContainerType = .none
      }
    }

    // Native text inputs keep UIKit's native traits and value for XCUITest (`toHaveValue`).
    if let input = view as? BakeTextInput {
      input.applyA11yLabel(descriptor.label)
      resolveFieldError(afterBinding: input)
      return
    }
    if let ta = view as? BakeTextArea {
      ta.applyA11yLabel(descriptor.label)
      resolveFieldError(afterBinding: ta)
      return
    }

    if view is UIDatePicker || view is UIColorWell {
      view.accessibilityLabel = descriptor.label
      if let parent = view.superview { Self.openHeading(parent) }
      return
    }

    let uiTraits = descriptor.traits.uiAccessibilityTraits

    if let ctrl = view as? BakeControlContainer {
      ctrl.applyA11y(
        identifier: descriptor.identifier,
        label: descriptor.label,
        traits: uiTraits,
        value: descriptor.value,
        overrideNativeTraits: descriptor.overrideNativeControlTraits
      )
      return
    }

    view.accessibilityTraits = uiTraits
    view.accessibilityValue = descriptor.value

    let context = BakeA11yViewContext(
      isTextView: view is BakeText,
      hasSubviews: !view.subviews.isEmpty,
      hasAccessibleButtonChild: view.subviews.contains {
        $0.isAccessibilityElement && $0.accessibilityTraits.contains(.button)
      }
    )
    let isLeafRole = descriptor.isAccessibilityElement(in: context)
    view.isAccessibilityElement = isLeafRole && (view as? BakeText)?.accessibilityElements == nil
    let label = descriptor.resolvedLabel(isAccessibilityElement: isLeafRole)
    if uiTraits.contains(.header), let label, (1...6).contains(descriptor.headingLevel) {
      view.accessibilityAttributedLabel = NSAttributedString(
        string: label, attributes: [.accessibilityTextHeadingLevel: NSNumber(value: descriptor.headingLevel)]
      )
    } else {
      view.accessibilityLabel = label
    }
    // A heading that became a leaf before this button was made one would hide it.
    if descriptor.shouldOpenParentHeading(isAccessibilityElement: isLeafRole), let heading = view.superview {
      Self.openHeading(heading)
    }
  }

  // A field without listeners has no handler binding. In that case verify the
  // mounted handle itself, including on the initial commit before setHandlers runs.
  private func resolveFieldError(afterBinding view: UIView) {
    guard docPtr != nil else { return }
    let key = ObjectIdentifier(view)
    let pendingID = pendingBindings[key]?.1
    let binding = pendingID == nil ? viewToNode[key].flatMap { handlerBinding($0) } : nil
    enqueueCommand { [weak self, weak view] in
      guard let self, let view, let doc = self.docPtr else { return }
      if let binding, self.handlerBinding(binding.node) !== binding { return }
      let node: OpaquePointer?
      if let pendingID { node = doc.use({ core in bake_native_doc_node_by_id(core, pendingID) }) }
      else { node = self.findNode(for: view) }
      guard let node, let ptr = bake_native_node_view(node), bakeMountedView(ptr) === view else { return }
      let error = bakeFieldErrorMessage(node)
      (view as? BakeTextInput)?.a11yError = error
      (view as? BakeTextArea)?.a11yError = error
    }
  }

  /// A heading wrapping a button (an accordion trigger in an <h3>) is a container, not a leaf
  /// element: its button has to stay reachable by VoiceOver and XCUITest, as in Chromium. The
  /// heading's own props may be applied before its button exists or is a button.
  static func openHeading(_ heading: UIView) {
    guard BakeA11yDescriptor.shouldOpenHeading(
      isTextView: heading is BakeText,
      isAccessibilityElement: heading.isAccessibilityElement,
      isHeader: heading.accessibilityTraits.contains(.header)
    ) else { return }
    heading.isAccessibilityElement = false
    heading.accessibilityLabel = nil
  }
}
#endif
