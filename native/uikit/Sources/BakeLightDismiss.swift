#if canImport(UIKit)
import UIKit

/// HTML's light dismiss on a touch screen: a press outside the top auto popover, and outside the
/// element that showed it, closes the popover; the press still goes on to what is under it. The
/// core decides which popover a press closes (`bake_native_doc_light_dismiss_target`); this finds the
/// node under the press and closes what the core names. As in HTML, which records the popover at
/// pointerdown, a press closes only a popover that was already open when the finger went down: a
/// long press that opens a menu does not close it again as it lifts.
@MainActor
struct BakeLightDismiss {
  /// The node `view` draws, if any.
  let node: (UIView) -> OpaquePointer?
  /// The popover a press on a node (nil: on nothing) closes, if any.
  let target: (OpaquePointer?) -> OpaquePointer?
  /// Hides the popover and tells the page.
  let dismiss: (OpaquePointer) -> Void

  /// A press on `view` (the hit view; nil: on nothing) that began while `openAtStart` was the
  /// popover a press closes (nil: none was open). Returns whether it closed a popover.
  @discardableResult
  func press(on view: UIView?, openAtStart: OpaquePointer?) -> Bool {
    var current = view
    var hit: OpaquePointer?
    while let v = current {
      if let n = node(v) {
        hit = n
        break
      }
      current = v.superview
    }
    guard let popover = target(hit), popover == openAtStart else { return false }
    dismiss(popover)
    return true
  }
}

/// A tap that sees every press in the page without taking it from the control under it.
final class BakeLightDismissTapGesture: BakeNativeTapGesture, UIGestureRecognizerDelegate {
  /// Runs as the first finger goes down, before the press can open anything.
  var began: (@MainActor () -> Void)?

  override init(_ body: @escaping @MainActor (UIGestureRecognizer) -> Void) {
    super.init(body)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    delegate = self
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if numberOfTouches == 0 || numberOfTouches == touches.count { began?() }
    super.touchesBegan(touches, with: event)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    true
  }
}
#endif
