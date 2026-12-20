#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  // MARK: - Keyboard Frame Tracking & Non-Fixed Keyboard Avoidance

  func findFirstResponder(in view: UIView) -> UIView? {
    if view.isFirstResponder { return view }
    for sub in view.subviews {
      if let found = findFirstResponder(in: sub) { return found }
    }
    return nil
  }

  private func isInsideModal(_ view: UIView) -> Bool {
    var cur: UIView? = view
    while let v = cur, v !== pageContentView, v !== pageScrollView {
      if v is BakeModalView || v.accessibilityViewIsModal || v.bakeIsHoistedOverlay {
        return true
      }
      cur = v.superview
    }
    return false
  }

  /// The outermost `position: fixed` box `view` is in, if any.
  private func fixedBox(of view: UIView) -> UIView? {
    var found: UIView?
    var cur: UIView? = view
    while let v = cur, v !== pageContentView, v !== pageScrollView {
      if v.bakeIsFixedPosition { found = v }
      cur = v.superview
    }
    return found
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
    let visible = spec.height > 0.5 || (phase == 2 && spec.targetHeight > 0.5)
    UIView.performWithoutAnimation {
      if bake_native_doc_keyboard(
        doc, Double(spec.height), Double(spec.targetHeight), Double(self.cssSafeInsets().bottom),
        spec.progress, spec.durationMs, phase, visible
      ) {
        self.sendHostEventValue("__bakeKeyboard", payload: nil)
      }
    }
  }

  /// One show or hide is one willShow/didShow (willHide/didHide) pair, as on Android: iOS posts
  /// keyboardWillChangeFrame and keyboardWillShow/Hide for the same transition, reposts an
  /// unchanged frame when focus moves between fields, and posts a new frame while the keyboard
  /// is still moving when it changes (numeric to text). A notification for the height the
  /// keyboard is at or moving to does nothing; a new height in the same direction carries the
  /// transition on to it; the opposite direction ends the interrupted transition first.
  private func driveKeyboardTransition(to targetH: CGFloat, duration: Double) {
    let inFlight = keyboardLink != nil
    guard let plan = BakeKeyboardAvoidanceLogic.planTransition(
      inFlight: inFlight,
      currentRenderedH: keyboardCurrentRenderedH,
      animTargetH: keyboardAnimTargetH,
      targetH: targetH,
      duration: duration
    ) else { return }

    keyboardLink?.invalidate()
    keyboardLink = nil
    keyboardMotion.removeFromSuperview()
    keyboardAnimTargetH = targetH

    if let interrupting = plan.interruptingEndEvent {
      emitKeyboardEvent(interrupting)
    }
    if let will = plan.willEvent {
      emitKeyboardEvent(will)
    }
    if let immediateDid = plan.immediateDidEvent {
      keyboardCurrentRenderedH = targetH
      emitKeyboardEvent(immediateDid)
      return
    }

    let startH = plan.startHeight
    let showing = plan.showing
    let durMs = plan.durationMs
    // Sample UIKit's keyboard curve in the display's refresh cycle, including in
    // tracking mode. The zero-size view carries the animation, not any content.
    let start = CACurrentMediaTime()
    let animated = UIView.areAnimationsEnabled && window?.windowScene?.activationState == .foregroundActive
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
    keyboardLink = BakeNativeDisplayLink { [weak self] link in
      guard let self else { return }
      let elapsed = max(0, link.targetTimestamp - start)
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
        durationMs: durMs
      ) else { return }
      if step.done {
        self.keyboardLink?.invalidate()
        self.keyboardLink = nil
        self.keyboardMotion.removeFromSuperview()
      }
      self.keyboardCurrentRenderedH = step.renderedHeight
      self.emitKeyboardEvent(step.event)
    }
    keyboardLink?.add()
  }

  func handleKeyboardFrameChange(kbScreenRect: CGRect, duration: Double, curve: UInt = 7) {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in
        self?.handleKeyboardFrameChange(kbScreenRect: kbScreenRect, duration: duration, curve: curve)
      }
      return
    }
    let kbInSelf = convert(kbScreenRect, from: nil)
    let refMaxY = bounds.height > 0 ? bounds.maxY : viewportSize.height
    let overlap = BakeKeyboardAvoidanceLogic.computeOverlap(
      keyboardMinYInView: kbInSelf.minY,
      referenceMaxY: refMaxY
    )
    keyboardOverlap = overlap
    overlayKeyboardPan = min(overlayKeyboardPan, overlap)
    keyboardAnimation = (duration, UIView.AnimationOptions(rawValue: curve << 16))
    driveKeyboardTransition(to: overlap, duration: duration)

    if overlap <= 0 {
      keyboardScreenRect = nil
      emitVisualViewportIfChanged()
      handleKeyboardAvoidanceHide()
      return
    }
    keyboardScreenRect = kbScreenRect
    if let responder = findFirstResponder(in: pageContentView) {
      avoidKeyboard(for: responder)
    }
    emitVisualViewportIfChanged()
  }

  /// Keeps `field` (focused) in sight above the keyboard, as Chromium keeps a focused editable
  /// in the visual viewport: a field in the page's flow is scrolled up; a field in a
  /// `position: fixed` box (a bottom composer) has the whole page panned up with the keyboard,
  /// so its box sits right on the keyboard (Safari's visual viewport offsetTop).
  func avoidKeyboard(for field: UIView) {
    let hasTopOverlay = hoistedOverlayView != nil
      || hoistedModalView != nil
      || (doc != nil && bake_native_doc_top_overlay_view(doc!) != nil)
    guard BakeKeyboardAvoidanceLogic.shouldAvoid(
      mode: keyboardAvoidanceMode,
      hasKeyboardRect: keyboardScreenRect != nil,
      keyboardOverlap: keyboardOverlap,
      fitsContent: fitsContent,
      hasWindow: window != nil,
      hasActiveOverlayOrModal: hasTopOverlay,
      isInsideModal: isInsideModal(field)
    ), let kbScreenRect = keyboardScreenRect else { return }
    guard field.isDescendant(of: pageContentView) else { return }

    let (duration, curve) = keyboardAnimation
    let animate = { (changes: @escaping () -> Void) in
      if UIView.areAnimationsEnabled && duration > 0 {
        UIView.animate(withDuration: duration, delay: 0, options: [curve, .beginFromCurrentState], animations: changes)
      } else {
        changes()
      }
    }

    if let box = fixedBox(of: field) {
      // Where the box and the keyboard would be with no pan.
      let kbTop = convert(kbScreenRect, from: nil).minY - bounds.minY
      let boxRect = box.convert(box.bounds, to: self).offsetBy(dx: 0, dy: -bounds.minY)
      let fieldRect = field.convert(field.bounds, to: self).offsetBy(dx: 0, dy: -bounds.minY)
      let pan = BakeKeyboardAvoidanceLogic.computeFixedBoxPan(
        keyboardTopUnpanned: kbTop,
        boxMaxYUnpanned: boxRect.maxY,
        fieldMinYUnpanned: fieldRect.minY
      )
      guard abs(pan - keyboardPan) > 0.5 else { return }
      keyboardPan = pan
      animate { self.bounds.origin.y = pan }
      emitVisualViewportIfChanged()
      return
    }
    if keyboardPan != 0 {
      keyboardPan = 0
      animate { self.bounds.origin.y = 0 }
    }

    guard usesPageScrollView else { return }
    keyboardBottomInset = keyboardOverlap
    syncPageScrollBottomInset()

    let kbInSelf = convert(kbScreenRect, from: nil)
    let fieldInSelf = field.convert(field.bounds, to: self)
    guard let targetY = BakeKeyboardAvoidanceLogic.computeFlowScrollTargetY(
      keyboardMinYInView: kbInSelf.minY,
      fieldFrameInView: fieldInSelf,
      currentOffsetY: pageScrollView.contentOffset.y,
      contentHeight: pageScrollView.contentSize.height,
      adjustedTopInset: pageScrollView.adjustedContentInset.top,
      adjustedBottomInset: pageScrollView.adjustedContentInset.bottom,
      scrollBoundsHeight: pageScrollView.bounds.height
    ) else { return }
    let targetOffset = CGPoint(x: pageScrollView.contentOffset.x, y: targetY)
    animate { self.pageScrollView.contentOffset = targetOffset }
  }

  func handleKeyboardWillHide() {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.handleKeyboardWillHide() }
      return
    }
    let duration = keyboardAnimation.0
    keyboardOverlap = 0
    overlayKeyboardPan = 0
    keyboardScreenRect = nil
    driveKeyboardTransition(to: 0, duration: duration)
    handleKeyboardAvoidanceHide()
    emitVisualViewportIfChanged()
  }

  func handleKeyboardAvoidanceHide() {
    guard !fitsContent else { return }
    if keyboardPan != 0 {
      keyboardPan = 0
      let (duration, curve) = keyboardAnimation
      if UIView.areAnimationsEnabled && duration > 0 {
        UIView.animate(withDuration: duration, delay: 0, options: [curve, .beginFromCurrentState]) { self.bounds.origin.y = 0 }
      } else {
        bounds.origin.y = 0
      }
    }
    guard keyboardBottomInset > 0 else { return }
    let savedOffset = pageScrollView.contentOffset
    keyboardBottomInset = 0
    syncPageScrollBottomInset()
    let clampedY = BakeKeyboardAvoidanceLogic.clampScrollOffsetY(
      savedOffsetY: savedOffset.y,
      contentHeight: pageScrollView.contentSize.height,
      adjustedTopInset: pageScrollView.adjustedContentInset.top,
      adjustedBottomInset: pageScrollView.adjustedContentInset.bottom,
      scrollBoundsHeight: pageScrollView.bounds.height
    )
    if abs(pageScrollView.contentOffset.y - clampedY) > 0.5 {
      pageScrollView.contentOffset = CGPoint(x: savedOffset.x, y: clampedY)
    }
  }
}
#endif
