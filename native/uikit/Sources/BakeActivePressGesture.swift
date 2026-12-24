#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Observe the primary contact even on plain elements with no event handlers. This observer
/// never recognizes a gesture or prevents the control, scroll view or pointer recognizer.
final class BakeActivePressGesture: UIGestureRecognizer, UIGestureRecognizerDelegate {
  private let update: @MainActor (CGPoint?, Bool) -> Void
  private var primary: ObjectIdentifier?
  private var press = BakePressTracker()

  init(update: @escaping @MainActor (CGPoint?, Bool) -> Void) {
    self.update = update
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    delegate = self
  }

  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

  /// A UIKit presentation is outside the page hierarchy. A popover may in turn be hosted
  /// above a modal, so only the innermost observer should own this contact.
  static func nearest(to view: UIView?) -> BakeActivePressGesture? {
    var current = view
    while let v = current {
      if let observer = v.gestureRecognizers?.first(where: { $0 is BakeActivePressGesture }) {
        return observer as? BakeActivePressGesture
      }
      current = v.superview
    }
    return nil
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard primary == nil, Self.nearest(to: touch.view) === self else { return false }
    // Update before descendant pointerdown callbacks can synchronously read the layout.
    primary = ObjectIdentifier(touch)
    press.began(at: touch.location(in: nil), fingers: 1)
    update(touch.location(in: view), false)
    return true
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = touches.first, !press.moved(to: touch.location(in: nil)) else { return }
    finish()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    if let touch = touches.first { releaseIfPrimary(touch, cancelled: false) }
    finish()
  }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish() }

  /// A descendant recognizer can run before this observer on release or scroll takeover.
  /// Clear only the original contact, so a second finger cannot release the first.
  func releaseIfPrimary(_ touch: UITouch, cancelled: Bool) {
    guard primary == ObjectIdentifier(touch) else { return }
    primary = nil
    let tap = !cancelled && press.ended(at: touch.location(in: nil))
    update(tap ? touch.location(in: view) : nil, tap)
  }

  private func finish() {
    clear()
    if state == .possible { state = .failed }
  }

  private func clear() {
    guard primary != nil else { return }
    primary = nil
    update(nil, false)
  }

  override func reset() {
    clear()
    press = BakePressTracker()
    super.reset()
  }
}

extension BakeNativeRootView {
  /// Coordinate spaces of bake_native_doc_set_touch_active. Zero ends the contact.
  enum PressSurface: UInt8 { case page = 1, modal = 2, sheet = 3 }

  func observeActivePress(in container: UIView, surface: PressSurface) {
    container.addGestureRecognizer(BakeActivePressGesture { [weak self, weak container] point, release in
      guard let self else { return }
      if let point, let container {
        let local = self.pressPoint(point, in: container, surface: surface)
        self.updateActivePress(at: local, surface: surface.rawValue, release: release)
      } else {
        self.updateActivePress(at: .zero, surface: 0)
      }
    })
  }

  func pressPoint(_ point: CGPoint, in container: UIView, surface: PressSurface) -> CGPoint {
    switch surface {
    case .page:
      let local = convert(point, from: container)
      return CGPoint(x: local.x - pageViewportOrigin.x, y: local.y - pageViewportOrigin.y)
    case .modal:
      // Core inverts the dialog transform. Keep the pre-transform host placement here.
      guard let dialog = hoistedModalView else { return point }
      let origin = dialog.bakeLayoutFrame.origin
      let offset = dialog.bakeHoistedOriginOffset ?? .zero
      return CGPoint(x: point.x - origin.x - offset.x, y: point.y - origin.y - offset.y)
    case .sheet:
      // BakeSheetViewController attaches the sheet at (0, 0) inside a scrolling container.
      return hoistedSheetView?.superview?.convert(point, from: container) ?? point
    }
  }

  private func updateActivePress(at point: CGPoint, surface: UInt8, release: Bool = false) {
    guard let doc else { return }
    var changed: UInt8 = 0
    if release {
      if let node = doc.use({ core in bake_native_doc_release_touch(core, Float(point.x), Float(point.y), &changed) }) {
        host.onDispatchEvent?(node, "pressoutside", 0, nil)
      }
    } else {
      changed = doc.use { core in bake_native_doc_set_touch_active(core, Float(point.x), Float(point.y), surface) }
    }
    guard changed != 0, self.doc === doc else { return }
    doc.use { core in bake_native_doc_commit_current(core, nil) }
    settlePendingLayoutUpdates(doc: doc)
    updateMotionLink()
    schedulePostCommitChromeSync()
  }
}
#endif
