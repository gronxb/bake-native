#if canImport(UIKit)
import CBakeNativeRust
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Lightweight gesture recognizer that forwards raw touches as DOM PointerEvents
/// (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`) without blocking taps or scrolls.
/// Supports simultaneous multi-touch with stable per-touch `pointerId` and event `timeStamp`.
@MainActor
final class BakePointerRecognizer: UIGestureRecognizer, UIGestureRecognizerDelegate {
  private final class WeakPan: @unchecked Sendable {
    weak var pan: UIPanGestureRecognizer?
    init(_ pan: UIPanGestureRecognizer) { self.pan = pan }
  }

  private final class PanWatchBox: @unchecked Sendable {
    var target: BakeNativeTargetAction?
    var pans: [ObjectIdentifier: WeakPan] = [:]
  }

  private let onPointer: @MainActor (String, [String: Any]) -> Void
  private weak var owningRootView: BakeNativeRootView?
  private var activeTouches: [ObjectIdentifier: Int] = [:]
  private var activeTouchObjs: [ObjectIdentifier: UITouch] = [:]
  private nonisolated(unsafe) let panWatch = PanWatchBox()
  /// Shared by every view's recognizer: JS keys pointer capture by `pointerId`, so two fingers on
  /// two views (a joystick and a fire button) must not share one. 1 is the mouse.
  private static var nextPointerId = 2

  private func ensurePanTarget() -> BakeNativeTargetAction {
    if let existing = panWatch.target { return existing }
    let created = BakeNativeTargetAction { [weak self] sender in
      if let pan = sender as? UIPanGestureRecognizer {
        self?.panChanged(pan)
      }
    }
    panWatch.target = created
    return created
  }

  deinit {
    let box = panWatch
    if box.target != nil && !box.pans.isEmpty {
      DispatchQueue.main.async {
        guard let target = box.target else { return }
        for entry in box.pans.values {
          entry.pan?.removeTarget(target, action: BakeNativeTargetAction.selector)
        }
        box.pans.removeAll()
      }
    }
  }

  init(rootView: BakeNativeRootView? = nil, onPointer: @escaping @MainActor (String, [String: Any]) -> Void) {
    self.owningRootView = rootView
    self.onPointer = onPointer
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    requiresExclusiveTouchType = false
    delegate = self
  }

  private var blocksPanGestures: Bool {
    guard let v = view else { return false }
    var cur: UIView? = v
    while let c = cur {
      if (c.bakeTouchActionMask & UInt32(BAKE_HANDLER_TOUCH_ACTION_NONE)) != 0 {
        return true
      }
      if c is BakeNativeRootView { break }
      cur = c.superview
    }
    return false
  }

  override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool {
    (preventedGestureRecognizer is UIPanGestureRecognizer) && blocksPanGestures
  }

  override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    if (otherGestureRecognizer is UIPanGestureRecognizer) && blocksPanGestures {
      return false
    }
    return true
  }

  private func enclosingRootView() -> BakeNativeRootView? {
    var cur = view
    while let v = cur {
      if let root = v as? BakeNativeRootView { return root }
      cur = v.superview
    }
    return nil
  }

  private func watchScrollViews(above startView: UIView?) {
    var cur = startView
    while let v = cur {
      if let sv = v as? UIScrollView {
        let pan = sv.panGestureRecognizer
        let key = ObjectIdentifier(pan)
        if panWatch.pans[key]?.pan == nil {
          let target = ensurePanTarget()
          pan.addTarget(target, action: BakeNativeTargetAction.selector)
          panWatch.pans[key] = WeakPan(pan)
        }
      }
      cur = v.superview
    }
  }

  private func panChanged(_ pan: UIPanGestureRecognizer) {
    guard pan.state == .began, let sv = pan.view as? UIScrollView, sv.isScrollEnabled else { return }
    let tsMs = ProcessInfo.processInfo.systemUptime * 1000.0
    for (key, touch) in activeTouchObjs {
      guard let pid = activeTouches[key],
            touch.view.map({ $0 === sv || $0.isDescendant(of: sv) }) ?? false else { continue }
      let axes = bakeEffectiveTouchActionAxes(from: touch.view, stopAt: sv)
      if !axes.allowX && !axes.allowY { continue }
      activeTouches.removeValue(forKey: key)
      activeTouchObjs.removeValue(forKey: key)
      dispatch("pointercancel", touch: touch, pointerId: pid, buttons: 0, tsMs: tsMs)
    }
    // A relayed touch is not one of this recognizer's own, which then never left .possible.
    if activeTouches.isEmpty, state != .possible {
      state = .cancelled
    }
  }

  private var moveHistory = Data()

  private func dispatch(
    _ type: String, touch: UITouch, pointerId: Int, buttons: Int, tsMs: Double,
    history: ArraySlice<UITouch> = []
  ) {
    if type == "pointerup" || type == "pointercancel" {
      BakeActivePressGesture.nearest(to: touch.view ?? view)?.releaseIfPrimary(touch, cancelled: type == "pointercancel")
    }
    let place = BakePointerPlace(of: touch, in: view, page: enclosingRootView(), root: owningRootView)
    var payload = place.payload(
      pointerId: pointerId, buttons: buttons, pointerType: Self.pointerType(of: touch), tsMs: tsMs
    )
    if !history.isEmpty {
      // Reuse the packed triples. Data keeps a queued delivery intact by copy-on-write.
      moveHistory.count = history.count * 3 * MemoryLayout<Double>.stride
      moveHistory.withUnsafeMutableBytes { bytes in
        let values = bytes.bindMemory(to: Double.self)
        for (i, sample) in history.enumerated() {
          let point = sample.location(in: place.space)
          values[3 * i] = Double(point.x - place.origin.x)
          values[3 * i + 1] = Double(point.y - place.origin.y)
          values[3 * i + 2] = sample.timestamp * 1000
        }
      }
      payload["coalesced"] = moveHistory
    }
    onPointer(type, payload)
  }

  /// The view a hovering pointer over `hit` is reported over: the nearest view with pointer
  /// handlers at or above it, not past `root` (nil: none), as a touch there would go to it.
  static func pointerView(over hit: UIView?, root: UIView) -> UIView? {
    var cur = hit
    while let v = cur {
      if v.bakeHasPointerHandler { return v }
      if v === root { return nil }
      cur = v.superview
    }
    return nil
  }

  /// A trackpad or mouse click (an indirect pointer, which hovers) is a mouse to the web, as
  /// Safari on iPad reports it; a finger or pencil is a touch.
  static func pointerType(of touch: UITouch) -> String {
    touch.type == .indirectPointer ? "mouse" : "touch"
  }

  /// A touch belongs to the nearest view with pointer handlers above the view it hit, as the
  /// other hosts send a press to the nearest handler. Ancestors do not send it again.
  static func owns(hit: UIView?, owner: UIView) -> Bool {
    var cur = hit
    while let v = cur, v !== owner {
      if v.bakeHasPointerHandler { return false }
      cur = v.superview
    }
    return cur != nil
  }

  private func isNearestPointerView(for touch: UITouch) -> Bool {
    guard let mine = view, !BakeActivePressGesture.relaysPointer(of: touch) else { return false }
    return Self.owns(hit: touch.view, owner: mine)
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesBegan(touches, with: event)
    let tsMs = event.timestamp * 1000.0
    for t in touches {
      let key = ObjectIdentifier(t)
      if activeTouches[key] == nil && !isNearestPointerView(for: t) {
        ignore(t, for: event)
        continue
      }
      let pid: Int
      if let existing = activeTouches[key] {
        pid = existing
      } else {
        // The one mouse is pointer 1, as on the web; each touch contact gets its own id.
        pid = t.type == .indirectPointer ? 1 : Self.nextPointerId
        if t.type != .indirectPointer { Self.nextPointerId += 1 }
        activeTouches[key] = pid
        activeTouchObjs[key] = t
        watchScrollViews(above: t.view)
      }
      state = (state == .possible) ? .began : .changed
      dispatch("pointerdown", touch: t, pointerId: pid, buttons: 1, tsMs: tsMs)
    }
    if activeTouches.isEmpty && state == .possible {
      state = .failed
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesMoved(touches, with: event)
    var moved = false
    for t in touches {
      if let pid = activeTouches[ObjectIdentifier(t)] {
        if !moved {
          state = .changed
          moved = true
        }
        // UIKit ends the sequence with a copy of t. The parent supplies that point once.
        let history: ArraySlice<UITouch> = event.coalescedTouches(for: t)?.dropLast() ?? []
        dispatch("pointermove", touch: t, pointerId: pid, buttons: 1, tsMs: t.timestamp * 1000, history: history)
      }
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesEnded(touches, with: event)
    let tsMs = event.timestamp * 1000.0
    for t in touches {
      let key = ObjectIdentifier(t)
      activeTouchObjs.removeValue(forKey: key)
      if let pid = activeTouches.removeValue(forKey: key) {
        if let moves: ArraySlice<UITouch> = event.coalescedTouches(for: t)?.dropLast(), let last = moves.last {
          dispatch("pointermove", touch: last, pointerId: pid, buttons: 1,
                   tsMs: last.timestamp * 1000, history: moves.dropLast())
        }
        dispatch("pointerup", touch: t, pointerId: pid, buttons: 0, tsMs: tsMs)
      }
    }
    if activeTouches.isEmpty {
      state = .ended
    }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesCancelled(touches, with: event)
    let tsMs = event.timestamp * 1000.0
    for t in touches {
      let key = ObjectIdentifier(t)
      activeTouchObjs.removeValue(forKey: key)
      if let pid = activeTouches.removeValue(forKey: key) {
        dispatch("pointercancel", touch: t, pointerId: pid, buttons: 0, tsMs: tsMs)
      }
    }
    if activeTouches.isEmpty {
      state = .cancelled
    }
  }

  // MARK: - A touch that stopped a coasting scroll
  // UIKit gives it to the scroll view alone. It is still a pointer over this view, as in a browser,
  // so the observer that got the touch passes it on.

  func relayBegan(_ touch: UITouch) {
    let key = ObjectIdentifier(touch)
    guard activeTouches[key] == nil else { return }
    let id = Self.nextPointerId
    Self.nextPointerId += 1
    activeTouches[key] = id
    activeTouchObjs[key] = touch
    // The pan of the scroll view that has the touch ends it with a pointercancel.
    watchScrollViews(above: touch.view)
    dispatch("pointerdown", touch: touch, pointerId: id, buttons: 1, tsMs: touch.timestamp * 1000)
  }

  func relayMoved(_ touch: UITouch) {
    guard let id = activeTouches[ObjectIdentifier(touch)] else { return }
    dispatch("pointermove", touch: touch, pointerId: id, buttons: 1, tsMs: touch.timestamp * 1000)
  }

  func relayEnded(_ touch: UITouch, cancelled: Bool) {
    let key = ObjectIdentifier(touch)
    activeTouchObjs.removeValue(forKey: key)
    guard let id = activeTouches.removeValue(forKey: key) else { return }
    dispatch(cancelled ? "pointercancel" : "pointerup", touch: touch, pointerId: id, buttons: 0,
             tsMs: touch.timestamp * 1000)
  }

  override func reset() {
    super.reset()
    activeTouches.removeAll()
    activeTouchObjs.removeAll()
  }
}

/// Where a touch is, in the window and on the page. Kept, it still answers after the touch moved on.
@MainActor
struct BakePointerPlace {
  /// The view whose coordinates a location is read in, and the page's origin there.
  let space: UIView?
  let origin: CGPoint
  private let client: CGPoint
  private let page: CGPoint

  /// `page` is the root view around `view`, if any. A presented dialog has only `root`.
  init(of touch: UITouch, in view: UIView?, page pageRoot: BakeNativeRootView?, root: BakeNativeRootView?) {
    let window = view?.window
    let viewport = pageRoot?.pageViewportOrigin ?? .zero
    space = window ?? pageRoot ?? view
    origin = window != nil ? .zero : viewport
    let coords = BakeRootLayoutLogic.resolvePointerCoords(
      pointInCoordView: touch.location(in: space),
      hasWindow: window != nil,
      pageViewportOrigin: viewport,
      scrollOffset: (pageRoot ?? root)?.pageScrollOffset ?? .zero
    )
    client = coords.client
    page = coords.page
  }

  func payload(pointerId: Int, buttons: Int, pointerType: String, tsMs: Double) -> [String: Any] {
    [
      "pointerId": pointerId,
      "clientX": Double(client.x),
      "clientY": Double(client.y),
      "pageX": Double(page.x),
      "pageY": Double(page.y),
      "buttons": buttons,
      "pointerType": pointerType,
      "timeStamp": tsMs,
    ]
  }
}
#endif
