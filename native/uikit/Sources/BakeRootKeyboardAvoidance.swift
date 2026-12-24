#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  private static func attachedView(_ view: UIView?) -> UIView? {
    guard let view, view.window != nil, view.bounds.height > 0 else { return nil }
    return view
  }

  private static func containsFirstResponder(_ root: UIView) -> Bool {
    if root.isFirstResponder { return true }
    for sub in root.subviews {
      if containsFirstResponder(sub) { return true }
    }
    return false
  }

  /// Surface that owns the focused field: the active Modal or Sheet when presented and owning
  /// focus (or active over the page), otherwise this embedded/full-window root view.
  func activeKeyboardSurface() -> UIView {
    let sheetView = Self.attachedView(presentedSheetVC?.view)
    let modalView = Self.attachedView(presentedModalVC?.view)
    if let sheetView, Self.containsFirstResponder(sheetView) { return sheetView }
    if let modalView, Self.containsFirstResponder(modalView) { return modalView }
    if Self.containsFirstResponder(self) { return self }
    return sheetView ?? modalView ?? self
  }

  /// Converts a screen-space keyboard frame (`UIResponder.keyboardFrameEndUserInfoKey`) into the
  /// target window's coordinate space so iPad Stage Manager / Slide Over offsets are accounted for.
  func convertKeyboardScreenRectToWindow(_ kbScreenRect: CGRect, in targetWindow: UIWindow?) -> CGRect {
    guard let win = targetWindow ?? self.window else { return kbScreenRect }
    if win.windowScene != nil {
      return win.convert(kbScreenRect, from: win.screen.coordinateSpace)
    }
    // Headless unit tests instantiate `UIWindow(frame:)` without a `UIWindowScene`, where
    // `screen.coordinateSpace` may ignore `win.frame.origin`. Subtract the window's screen origin.
    if abs(win.frame.origin.x) > 0.5 || abs(win.frame.origin.y) > 0.5 {
      return BakeKeyboardAvoidanceLogic.convertScreenRectToWindow(
        screenRect: kbScreenRect,
        windowFrameInScreen: win.frame
      )
    }
    return win.convert(kbScreenRect, from: win.screen.coordinateSpace)
  }

  private func keyboardReferenceScreenBounds(for targetWindow: UIWindow?) -> CGRect {
    guard let win = targetWindow ?? self.window else {
      return CGRect(origin: .zero, size: bounds.height > 0 ? bounds.size : viewportSize)
    }
    if win.windowScene != nil {
      return win.screen.bounds
    }
    if abs(win.frame.origin.x) > 0.5 || abs(win.frame.origin.y) > 0.5 {
      return win.screen.bounds.union(win.frame)
    }
    return win.frame
  }

  private func measureSurfaceOverlapAndWindowFrame(
    kbScreenRect: CGRect,
    on surface: UIView
  ) -> (overlap: CGFloat, kbInWindow: CGRect) {
    let win = surface.window ?? self.window
    let kbInWindow = convertKeyboardScreenRectToWindow(kbScreenRect, in: win)
    let surfaceFrameInWindow: CGRect
    if let win {
      if surface.bounds.height > 0 {
        surfaceFrameInWindow = surface.convert(surface.bounds, to: win)
      } else {
        let fallbackSize = CGSize(width: viewportSize.width, height: viewportSize.height)
        surfaceFrameInWindow = surface.convert(CGRect(origin: .zero, size: fallbackSize), to: win)
      }
    } else {
      let h = surface.bounds.height > 0 ? surface.bounds.height : viewportSize.height
      let w = surface.bounds.width > 0 ? surface.bounds.width : viewportSize.width
      surfaceFrameInWindow = CGRect(origin: .zero, size: CGSize(width: w, height: h))
    }
    let overlap = BakeKeyboardAvoidanceLogic.computeSurfaceOverlap(
      surfaceFrameInWindow: surfaceFrameInWindow,
      keyboardFrameInWindow: kbInWindow
    )
    return (overlap, kbInWindow)
  }

  private func hiddenKeyboardFrameInWindow(for targetWindow: UIWindow?, fallbackRect: CGRect? = nil) -> CGRect {
    if let fallbackRect {
      let converted = convertKeyboardScreenRectToWindow(fallbackRect, in: targetWindow)
      return CGRect(x: converted.minX, y: converted.minY, width: converted.width, height: 0)
    }
    if let win = targetWindow ?? self.window {
      return CGRect(x: 0, y: win.bounds.maxY, width: win.bounds.width, height: 0)
    }
    let w = bounds.width > 0 ? bounds.width : viewportSize.width
    let h = bounds.height > 0 ? bounds.height : viewportSize.height
    return CGRect(x: 0, y: h, width: w, height: 0)
  }

  private func emitKeyboardEvent(_ spec: BakeKeyboardEventSpec) {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.emitKeyboardEvent(spec) }
      return
    }
    guard let doc else { return }
    let phase: UInt8
    switch spec.state {
    case "didShow": phase = 1
    case "willShow": phase = 2
    case "willHide": phase = 3
    case "move": phase = 4
    default: phase = 0
    }
    let frame = spec.frameInWindow
    UIView.performWithoutAnimation {
      let observed = doc.use { core in bake_native_doc_keyboard(
        core, Double(spec.height), Double(spec.targetHeight), Double(self.cssSafeInsets().bottom),
        spec.progress, spec.durationMs, phase, spec.visible,
        Double(frame.minX), Double(frame.minY), Double(frame.width), Double(frame.height)
      ) }
      // UIScrollView callbacks can reenter Rust. Drain queued scroll commands after
      // the call returns, still inside the transform reset's UIKit transaction.
      if !host.pendingCommands.isEmpty { _ = host.flushPendingListUpdates() }
      if observed {
        self.sendHostEventValue("__bakeKeyboard", payload: nil)
      }
    }
  }

  /// Observes ancestor scroll views and container geometry only while the keyboard is open so
  /// scrolling or resizing an embedded card immediately re-measures its keyboard overlap.
  func updateKeyboardGeometryObservers() {
    keyboardGeometryObservations.removeAll()
    keyboardSurface = nil
    guard keyboardVisible else { return }
    let surface = activeKeyboardSurface()
    keyboardSurface = surface
    var current: UIView? = surface
    while let view = current, !(view is UIWindow) {
      if let scrollView = view as? UIScrollView {
        keyboardGeometryObservations.append(
          scrollView.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
            MainActor.assumeIsolated {
              self?.reconcileKeyboardOverlapForCurrentSurface()
            }
          }
        )
      }
      keyboardGeometryObservations.append(
        view.observe(\.bounds, options: [.new]) { [weak self] _, _ in
          MainActor.assumeIsolated {
            self?.reconcileKeyboardOverlapForCurrentSurface()
          }
        }
      )
      keyboardGeometryObservations.append(
        view.observe(\.center, options: [.new]) { [weak self] _, _ in
          MainActor.assumeIsolated {
            self?.reconcileKeyboardOverlapForCurrentSurface()
          }
        }
      )
      current = view.superview
    }
  }

  /// Re-measures keyboard overlap against the active surface after a host scroll, resize, or
  /// modal/sheet presentation change while the keyboard is open. It runs in each step of a scroll,
  /// so it takes the surface that `updateKeyboardGeometryObservers` found and does not look for it.
  func reconcileKeyboardOverlapForCurrentSurface() {
    guard keyboardVisible, keyboardLink == nil, !isReconcilingKeyboardOverlap,
          let kbScreenRect = lastKeyboardScreenRect
    else { return }
    isReconcilingKeyboardOverlap = true
    defer { isReconcilingKeyboardOverlap = false }
    let surface = Self.attachedView(keyboardSurface) ?? activeKeyboardSurface()
    let (overlap, kbInWindow) = measureSurfaceOverlapAndWindowFrame(kbScreenRect: kbScreenRect, on: surface)
    if abs(overlap - keyboardOverlap) < 0.5
      && BakeKeyboardAvoidanceLogic.framesNearlyEqual(kbInWindow, keyboardFrameInWindow)
    {
      return
    }
    keyboardOverlap = overlap
    keyboardCurrentRenderedH = overlap
    keyboardAnimTargetH = overlap
    keyboardFrameInWindow = kbInWindow
    keyboardAnimTargetFrame = kbInWindow
    emitKeyboardEvent(BakeKeyboardEventSpec(
      state: "didShow",
      height: overlap,
      targetHeight: overlap,
      progress: 1.0,
      durationMs: 0.0,
      visible: true,
      frameInWindow: kbInWindow
    ))
  }

  /// One show or hide is one willShow/didShow (willHide/didHide) pair, as on Android: iOS posts
  /// keyboardWillChangeFrame and keyboardWillShow/Hide for the same transition, reposts an
  /// unchanged frame when focus moves between fields, and posts a new frame while the keyboard
  /// is still moving when it changes (numeric to text). A notification for the height the
  /// keyboard is at or moving to does nothing; a new height in the same direction carries the
  /// transition on to it; the opposite direction ends the interrupted transition first.
  private func driveKeyboardTransition(
    to targetH: CGFloat,
    targetVisible: Bool,
    targetFrame: CGRect,
    duration: Double
  ) {
    let inFlight = keyboardLink != nil
    let startFrame = keyboardFrameInWindow == .zero
      ? CGRect(x: targetFrame.minX, y: targetFrame.maxY, width: targetFrame.width, height: 0)
      : keyboardFrameInWindow
    guard let plan = BakeKeyboardAvoidanceLogic.planTransition(
      inFlight: inFlight,
      currentRenderedH: keyboardCurrentRenderedH,
      animTargetH: keyboardAnimTargetH,
      targetH: targetH,
      duration: duration,
      currentVisible: keyboardVisible,
      animTargetVisible: keyboardAnimTargetVisible,
      targetVisible: targetVisible,
      currentFrame: startFrame,
      animTargetFrame: keyboardAnimTargetFrame,
      targetFrame: targetFrame
    ) else { return }

    keyboardLink?.invalidate()
    keyboardLink = nil
    keyboardMotion.removeFromSuperview()
    keyboardAnimTargetH = targetH
    keyboardAnimTargetVisible = targetVisible
    keyboardAnimTargetFrame = plan.targetFrame

    if let interrupting = plan.interruptingEndEvent {
      emitKeyboardEvent(interrupting)
    }
    if let will = plan.willEvent {
      emitKeyboardEvent(will)
    }
    if let immediateDid = plan.immediateDidEvent {
      keyboardCurrentRenderedH = targetH
      keyboardVisible = targetVisible
      keyboardFrameInWindow = plan.targetFrame
      if !targetVisible { lastKeyboardScreenRect = nil }
      updateKeyboardGeometryObservers()
      emitKeyboardEvent(immediateDid)
      return
    }

    let startH = plan.startHeight
    let showing = plan.showing
    let durMs = plan.durationMs
    let planStartFrame = plan.startFrame
    let planTargetFrame = plan.targetFrame
    keyboardVisible = showing || startH > 0.5
    updateKeyboardGeometryObservers()
    // Sample UIKit's keyboard curve in the display's refresh cycle, including in
    // tracking mode. The zero-size view carries the animation, not any content.
    let start = CACurrentMediaTime()
    let animated = keyboardFrameDriver == nil && UIView.areAnimationsEnabled && window?.windowScene?.activationState == .foregroundActive
    if animated {
      keyboardMotion.layer.removeAllAnimations()
      keyboardMotion.center.y = startH
      addSubview(keyboardMotion)
      UIView.animate(withDuration: duration, delay: 0, options: keyboardAnimation.curve) {
        self.keyboardMotion.center.y = targetH
      }
      // Sample one refresh ahead: the layout committed on this tick is presented on the next one.
      let layer = keyboardMotion.layer
      if let motion = layer.animation(forKey: "position")?.copy() as? CAAnimation {
        motion.timeOffset = 1.0 / Double(window?.windowScene?.screen.maximumFramesPerSecond ?? 60)
        layer.add(motion, forKey: "position")
      }
    }
    let tick = { [weak self] (elapsed: TimeInterval) in
      guard let self else { return }
      var presentationY: CGFloat? = nil
      if animated && elapsed < duration {
        guard let layer = self.keyboardMotion.layer.presentation() else { return }
        presentationY = layer.position.y
      }
      guard let step = BakeKeyboardAvoidanceLogic.computeAnimationStep(
        startH: startH,
        targetH: targetH,
        showing: showing,
        elapsed: elapsed,
        duration: duration,
        presentationY: presentationY,
        durationMs: durMs,
        startFrame: planStartFrame,
        targetFrame: planTargetFrame
      ) else { return }
      if step.done {
        self.keyboardLink?.invalidate()
        self.keyboardLink = nil
        self.keyboardMotion.removeFromSuperview()
        self.keyboardVisible = showing
        if !showing { self.lastKeyboardScreenRect = nil }
        self.updateKeyboardGeometryObservers()
      }
      self.keyboardCurrentRenderedH = step.renderedHeight
      self.keyboardFrameInWindow = step.renderedFrame
      self.emitKeyboardEvent(step.event)
    }
    keyboardLink = BakeNativeDisplayLink { link in tick(max(0, link.targetTimestamp - start)) }
    if let keyboardFrameDriver {
      keyboardFrameDriver(tick)
    } else {
      keyboardLink?.add()
    }
  }

  func handleKeyboardFrameChange(
    kbScreenRect: CGRect,
    duration: Double,
    curve: UInt = 7,
    forceVisible: Bool? = nil
  ) {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in
        self?.handleKeyboardFrameChange(
          kbScreenRect: kbScreenRect,
          duration: duration,
          curve: curve,
          forceVisible: forceVisible
        )
      }
      return
    }
    let surface = activeKeyboardSurface()
    let (overlap, kbInWindow) = measureSurfaceOverlapAndWindowFrame(kbScreenRect: kbScreenRect, on: surface)
    let refBounds = keyboardReferenceScreenBounds(for: surface.window ?? self.window)
    let visible = forceVisible ?? BakeKeyboardAvoidanceLogic.isKeyboardVisibleOnScreen(
      keyboardScreenRect: kbScreenRect,
      referenceBounds: refBounds
    )
    let effectiveOverlap = visible ? overlap : 0
    if visible {
      lastKeyboardScreenRect = kbScreenRect
    }
    keyboardOverlap = effectiveOverlap
    keyboardAnimation = (duration, UIView.AnimationOptions(rawValue: curve << 16))
    let targetFrame = visible
      ? kbInWindow
      : hiddenKeyboardFrameInWindow(for: surface.window ?? self.window, fallbackRect: kbScreenRect)
    driveKeyboardTransition(
      to: effectiveOverlap,
      targetVisible: visible,
      targetFrame: targetFrame,
      duration: duration
    )
  }

  func handleKeyboardWillHide(kbScreenRect: CGRect? = nil, duration: Double? = nil) {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in
        self?.handleKeyboardWillHide(kbScreenRect: kbScreenRect, duration: duration)
      }
      return
    }
    let effectiveDuration = duration ?? keyboardAnimation.0
    let targetWindow = activeKeyboardSurface().window ?? self.window
    let hiddenFrame = hiddenKeyboardFrameInWindow(for: targetWindow, fallbackRect: kbScreenRect)
    keyboardOverlap = 0
    driveKeyboardTransition(
      to: 0,
      targetVisible: false,
      targetFrame: hiddenFrame,
      duration: effectiveDuration
    )
  }
}
#endif
