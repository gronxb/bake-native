#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Observe the primary contact even on plain elements with no event handlers. This observer
/// never recognizes a gesture or prevents the control, scroll view or pointer recognizer.
final class BakeActivePressGesture: UIGestureRecognizer, UIGestureRecognizerDelegate {
  /// What the primary contact did, at a point of this recognizer's view.
  enum Change { case down(CGPoint, stoppedScroll: Bool), lift(CGPoint), cancel }

  private let update: @MainActor (Change, UITouch?) -> Void
  private var primary: ObjectIdentifier?
  private weak var borrowedTap: BakeRelayTapGesture?
  private var cancelledBySecondFinger = false
  private var press = BakePressTracker()
  /// The touch that stopped a coasting scroll, and the pointer handler under it that UIKit skipped.
  private var stopper: ObjectIdentifier?
  private weak var relay: BakePointerRecognizer?

  init(update: @escaping @MainActor (Change, UITouch?) -> Void) {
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
  static func nearest(
    to view: UIView?, inspect: (UIView, [UIGestureRecognizer]) -> Void = { _, _ in }
  ) -> BakeActivePressGesture? {
    var current = view
    while let v = current {
      let recognizers = v.gestureRecognizers ?? []
      inspect(v, recognizers)
      if let observer = recognizers.first(where: { $0 is BakeActivePressGesture }) {
        return observer as? BakeActivePressGesture
      }
      current = v.superview
    }
    return nil
  }

  /// Whether `touch` only stopped a scroll. UIKit asks `shouldReceive` of every recognizer before any
  /// of them sees the touch, so this answers from `touchesBegan` on, when the scroll already stands.
  static func stoppedScroll(_ touch: UITouch) -> Bool {
    nearest(to: touch.view)?.stopper == ObjectIdentifier(touch)
  }

  /// Whether the pointer handler under `touch` gets it from here, so that none around it may.
  static func relaysPointer(of touch: UITouch) -> Bool {
    guard let observer = nearest(to: touch.view), observer.stopper == ObjectIdentifier(touch) else { return false }
    return observer.relay != nil
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard stopper == nil, !cancelledBySecondFinger else { return false }
    if let primary {
      // Ordinary buttons track their own fingers. Two lifted badges share the
      // root's single borrowed press, even when their recognizers are siblings.
      if primary != ObjectIdentifier(touch), borrowedTap != nil {
        cancelledBySecondFinger = true
        clear()
      }
      return false
    }

    // Find the innermost tap on the same walk that identifies this surface.
    // A recognizer installed later by pointerdown never receives this contact.
    var tap: BakeNativeTapGesture?
    let observer = Self.nearest(to: touch.view) { _, recognizers in
      guard tap == nil else { return }
      for case let candidate as BakeNativeTapGesture in recognizers where !(candidate is BakeDismissKeyboardTapGesture) {
        tap = candidate
        break
      }
    }
    guard observer === self else { return false }
    // Update before descendant pointerdown callbacks can synchronously read the layout.
    primary = ObjectIdentifier(touch)
    press.began(at: touch.location(in: nil), fingers: 1)
    let stops = touch.type != .indirectPointer && BakeCoasting.stops(at: touch.view, time: touch.timestamp)
    if stops { takeOver(touch) }
    borrowedTap = stops ? nil : tap as? BakeRelayTapGesture
    update(.down(touch.location(in: view), stoppedScroll: stops), touch)
    borrowedTap?.arm()
    return true
  }

  /// The scroll view keeps this touch, so the views under it are found without the event.
  private func takeOver(_ touch: UITouch) {
    stopper = ObjectIdentifier(touch)
    guard let taker = touch.view else { return }
    let content = taker.hitTest(touch.location(in: taker), with: nil)
    BakeCoasting.stopInner(from: content, upTo: taker, time: touch.timestamp)
    let handler = BakePointerRecognizer.pointerView(over: content, root: taker)
    // A handler on or around the scroll view gets the touch from UIKit itself.
    guard let handler, handler !== taker else { return }
    relay = handler.gestureRecognizers?.lazy.compactMap { $0 as? BakePointerRecognizer }.first
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = touches.first(where: { ObjectIdentifier($0) == stopper }) else { return }
    relay?.relayBegan(touch)
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    if stopper != nil {
      for touch in touches where ObjectIdentifier(touch) == stopper { relay?.relayMoved(touch) }
      return
    }
    guard let touch = touches.first, !press.moved(to: touch.location(in: nil)) else { return }
    finish()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    endRelay(touches, cancelled: false)
    if let touch = touches.first { releaseIfPrimary(touch, cancelled: false) }
    finish()
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    endRelay(touches, cancelled: true)
    finish()
  }

  private func endRelay(_ touches: Set<UITouch>, cancelled: Bool) {
    for touch in touches where ObjectIdentifier(touch) == stopper { relay?.relayEnded(touch, cancelled: cancelled) }
  }

  /// A descendant recognizer can run before this observer on release or scroll takeover.
  /// Clear only the original contact, so a second finger cannot release the first.
  func releaseIfPrimary(_ touch: UITouch, cancelled: Bool) {
    guard primary == ObjectIdentifier(touch) else { return }
    primary = nil
    let tap = !cancelled && press.ended(at: touch.location(in: nil))
    if !tap { borrowedTap?.disarm() }
    borrowedTap = nil
    update(tap ? .lift(touch.location(in: view)) : .cancel, touch)
  }

  private func finish() {
    clear()
    if state == .possible { state = .failed }
  }

  private func clear() {
    guard primary != nil else { return }
    primary = nil
    borrowedTap?.disarm()
    borrowedTap = nil
    update(.cancel, nil)
  }

  override func reset() {
    clear()
    if stopper != nil { BakeCoasting.forget() }
    stopper = nil
    cancelledBySecondFinger = false
    relay = nil
    press = BakePressTracker()
    super.reset()
  }
}

extension BakeNativeRootView {
  /// The surfaces a touch lands on, see `DocCore::touch_step`.
  enum PressSurface: UInt8 { case page = 1, modal = 2, sheet = 3 }

  func observeActivePress(in container: UIView, surface: PressSurface) {
    touchStream.root = self
    container.addGestureRecognizer(BakeActivePressGesture { [weak self, weak container] change, touch in
      guard let self, let container else { return }
      switch change {
      case .down(let point, let stoppedScroll):
        guard let touch else { return }
        var facts: BakeTouchStream.Facts = []
        if touch.type == .indirectPointer { facts.insert(.mouse) }
        if stoppedScroll { facts.insert(.stoppedScroll) }
        if BakeCoasting.hostCanScroll(around: touch.view) { facts.insert(.hostScrolls) }
        let page = container.isDescendant(of: self) ? self : nil
        self.touchStream.down(
          at: self.pressPoint(point, in: container, surface: surface), surface: surface, facts: facts,
          place: BakePointerPlace(of: touch, in: container, page: page, root: self)
        )
      case .lift(let point):
        self.touchStream.lift(at: self.pressPoint(point, in: container, surface: surface))
      case .cancel:
        self.touchStream.cancel()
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

  /// Shows a changed `:active` now.
  func commitActivePress(_ doc: BakeDocument) {
    doc.use { core in bake_native_doc_commit_current(core, nil) }
    settlePendingLayoutUpdates(doc: doc)
    updateMotionLink()
    schedulePostCommitChromeSync()
  }
}
#endif
