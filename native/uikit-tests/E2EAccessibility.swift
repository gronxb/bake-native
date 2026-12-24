#if canImport(UIKit) && DEBUG
import UIKit

/// The accessibility elements of a window that VoiceOver should reach, as JSON for the E2E dump: nested
/// `{kind, containerType, frame, label, value, identifier, traits, children}`, where `kind` is `element` (an
/// accessibility element) or `container` (a view with an accessibility container type, e.g. a dialog's
/// semantic group). A view that is neither passes its children up. Only a container has a `frame`, in window
/// coordinates: XCUITest leaves out a plain view that is a container, so its box is found nowhere else.
///
/// This is our reading of UIKit's rules, not VoiceOver itself. `UIAccessibility.h` says about
/// `accessibilityViewIsModal`: "elements outside this view will be ignored". So the topmost such view
/// hides everything outside it, also a page below a presented view controller, which is no sibling of it.
/// XCUITest lists what is outside, so a test cannot read this from its tree.
///
/// The Brownfield app compiles this file too (examples/ios-brownfield/project.yml).
@MainActor
enum E2EAccessibility {
  static func elements(in window: UIWindow) -> [[String: Any]] {
    topmostModal(in: window).map(nodes) ?? children(of: window)
  }

  /// The first view VoiceOver reaches in the window (the same walk as `elements`).
  static func firstElement(in window: UIWindow) -> UIView? {
    first(in: topmostModal(in: window) ?? window)
  }

  /// The frontmost view with `accessibilityViewIsModal`. Inside another one, the inner view counts.
  private static func topmostModal(in v: UIView) -> UIView? {
    if isSkipped(v) { return nil }
    if !isElement(v) {
      for s in v.subviews.reversed() { if let hit = topmostModal(in: s) { return hit } }
    }
    return v.accessibilityViewIsModal ? v : nil
  }

  private static func isSkipped(_ v: UIView) -> Bool {
    v.isHidden || v.alpha <= 0.01 || v.accessibilityElementsHidden
  }

  /// An accessibility element ends the walk: nothing inside it is an element of its own.
  private static func isElement(_ v: UIView) -> Bool {
    v.isAccessibilityElement && !(v is UIWindow)
  }

  private static func first(in v: UIView) -> UIView? {
    if isSkipped(v) { return nil }
    if isElement(v) { return v }
    for s in v.subviews { if let hit = first(in: s) { return hit } }
    return nil
  }

  private static func children(of v: UIView) -> [[String: Any]] {
    if let custom = v.accessibilityElements {
      return custom.flatMap { e -> [[String: Any]] in
        if let view = e as? UIView { return nodes(view) }
        if let obj = e as? NSObject { return [describe(obj, kind: "element", children: [])] }
        return []
      }
    }
    return v.subviews.flatMap(nodes)
  }

  private static func nodes(_ v: UIView) -> [[String: Any]] {
    if isSkipped(v) { return [] }
    if v.isAccessibilityElement { return [describe(v, kind: "element", children: [])] }
    let kids = children(of: v)
    if v.accessibilityContainerType != .none {
      return [describe(v, kind: "container", children: kids)]
    }
    return kids
  }

  private static func describe(_ o: NSObject, kind: String, children: [[String: Any]]) -> [String: Any] {
    let traits: [(UIAccessibilityTraits, String)] = [
      (.button, "button"), (.link, "link"), (.header, "header"), (.image, "image"), (.staticText, "staticText"),
      (.searchField, "searchField"), (.selected, "selected"), (.notEnabled, "notEnabled"),
      (.adjustable, "adjustable"), (.updatesFrequently, "updatesFrequently"), (.tabBar, "tabBar"),
    ]
    var d: [String: Any] = ["kind": kind, "traits": traits.filter { o.accessibilityTraits.contains($0.0) }.map(\.1)]
    if kind == "container", let v = o as? UIView {
      d["containerType"] = switch v.accessibilityContainerType {
      case .dataTable: "dataTable"
      case .list: "list"
      case .landmark: "landmark"
      case .semanticGroup: "semanticGroup"
      default: "none"
      }
      let frame = v.convert(v.bounds, to: nil)
      d["frame"] = [
        "x": Double(frame.minX), "y": Double(frame.minY),
        "width": Double(frame.width), "height": Double(frame.height),
      ]
    }
    if let l = o.accessibilityLabel { d["label"] = l }
    if let label = o.accessibilityAttributedLabel, label.length > 0,
       let level = label.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil) as? NSNumber {
      d["level"] = level
    }
    if let v = o.accessibilityValue { d["value"] = v }
    if let i = (o as? UIAccessibilityIdentification)?.accessibilityIdentifier, !i.isEmpty { d["identifier"] = i }
    if !children.isEmpty { d["children"] = children }
    return d
  }
}
#endif
