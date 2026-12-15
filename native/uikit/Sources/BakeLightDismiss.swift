#if canImport(UIKit)
import UIKit

/// HTML's light dismiss on a touch screen: a press outside the top auto popover, and outside the
/// element that showed it, closes the popover; the press still goes on to what is under it. The
/// core decides which popover a press closes (`bake_doc_light_dismiss_target`); this finds the
/// node under the press and closes what the core names.
@MainActor
struct BakeLightDismiss {
  /// The node `view` draws, if any.
  let node: (UIView) -> OpaquePointer?
  /// The popover a press on a node (nil: on nothing) closes, if any.
  let target: (OpaquePointer?) -> OpaquePointer?
  /// Hides the popover and tells the page.
  let dismiss: (OpaquePointer) -> Void

  /// A press on `view` (the hit view; nil: on nothing). Returns whether it closed a popover.
  @discardableResult
  func press(on view: UIView?) -> Bool {
    var current = view
    var hit: OpaquePointer?
    while let v = current {
      if let n = node(v) {
        hit = n
        break
      }
      current = v.superview
    }
    guard let popover = target(hit) else { return false }
    dismiss(popover)
    return true
  }
}

/// A tap that sees every press in the page without taking it from the control under it.
final class BakeLightDismissTapGesture: BakeNativeTapGesture, UIGestureRecognizerDelegate {
  override init(_ body: @escaping @MainActor (UITapGestureRecognizer) -> Void) {
    super.init(body)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    delegate = self
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    true
  }
}
#endif
