#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Observe the primary contact even on plain elements with no event handlers. This observer
/// never recognizes a gesture or prevents the control, scroll view or pointer recognizer.
final class BakeActivePressGesture: UIGestureRecognizer, UIGestureRecognizerDelegate {
  private let update: @MainActor (CGPoint?) -> Void
  private var primary: ObjectIdentifier?
  private var press = BakePressTracker()

  init(update: @escaping @MainActor (CGPoint?) -> Void) {
    self.update = update
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    delegate = self
  }

  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard primary == nil else { return false }
    // Update before descendant pointerdown callbacks can synchronously read the layout.
    primary = ObjectIdentifier(touch)
    press.began(at: touch.location(in: nil), fingers: 1)
    update(touch.location(in: view))
    return true
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = touches.first, !press.moved(to: touch.location(in: nil)) else { return }
    finish()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish() }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish() }

  /// A descendant recognizer can run before this observer on release or scroll takeover.
  /// Clear only the original contact, so a second finger cannot release the first.
  func releaseIfPrimary(_ touch: UITouch) {
    if primary == ObjectIdentifier(touch) { clear() }
  }

  private func finish() {
    clear()
    if state == .possible { state = .failed }
  }

  private func clear() {
    guard primary != nil else { return }
    primary = nil
    update(nil)
  }

  override func reset() {
    clear()
    press = BakePressTracker()
    super.reset()
  }
}

extension BakeNativeRootView {
  func updateActivePress(at point: CGPoint?) {
    guard let doc else { return }
    let origin = pageViewportOrigin
    let x = Float((point?.x ?? origin.x) - origin.x)
    let y = Float((point?.y ?? origin.y) - origin.y)
    guard bake_doc_set_touch_active(doc, x, y, point == nil ? 0 : 1) != 0 else { return }
    bake_doc_commit_current(doc, nil)
    settlePendingLayoutUpdates(doc: doc)
    updateMotionLink()
    schedulePostCommitChromeSync()
  }
}
#endif
