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

extension BakeUIKitHost {
  func applyA11y(view: UIView, props: bake_a11y_props) {
    let descriptor = BakeA11yDescriptor(props: props)

    view.accessibilityIdentifier = descriptor.hostViewIdentifier(
      isControlContainer: view is BakeControlContainer
    )
    view.accessibilityElementsHidden = descriptor.accessibilityElementsHidden
    view.accessibilityViewIsModal = descriptor.accessibilityViewIsModal
    if descriptor.containerKind == .semanticGroup {
      view.accessibilityContainerType = .semanticGroup
    } else if view.accessibilityContainerType == .semanticGroup {
      view.accessibilityContainerType = .none
    }

    // Native text inputs keep UIKit's native traits and value for XCUITest (`toHaveValue`).
    if let input = view as? BakeTextInput {
      input.applyA11yLabel(descriptor.label)
      input.a11yError = bakeFieldErrorMessage(findNode(for: view))
      return
    }
    if let ta = view as? BakeTextArea {
      ta.applyA11yLabel(descriptor.label)
      ta.a11yError = bakeFieldErrorMessage(findNode(for: view))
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
    view.isAccessibilityElement = isLeafRole
    view.accessibilityLabel = descriptor.resolvedLabel(isAccessibilityElement: isLeafRole)
    // A heading that became a leaf before this button was made one would hide it.
    if descriptor.shouldOpenParentHeading(isAccessibilityElement: isLeafRole), let heading = view.superview {
      Self.openHeading(heading)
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
