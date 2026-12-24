#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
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
      let observed = doc.use { core in bake_native_doc_keyboard(
        core, Double(spec.height), Double(spec.targetHeight), Double(self.cssSafeInsets().bottom),
        spec.progress, spec.durationMs, phase, visible
      ) }
      // UIScrollView callbacks can reenter Rust. Drain queued scroll commands after
      // the call returns, still inside the transform reset's UIKit transaction.
      if !host.pendingCommands.isEmpty { _ = host.flushPendingListUpdates() }
      if observed {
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
    keyboardLink = BakeNativeDisplayLink { link in tick(max(0, link.targetTimestamp - start)) }
    if let keyboardFrameDriver {
      keyboardFrameDriver(tick)
    } else {
      keyboardLink?.add()
    }
  }

  /// The covered part of what the user types in, as on Android (`imeOverlay()`): the window of an open
  /// `<Modal>`, else this root. The core clears a field in either one with the same number.
  private func coveredByKeyboard(_ windowRect: CGRect) -> CGFloat {
    if let modal = presentedModalVC?.viewIfLoaded, modal.window != nil, modal.bounds.height > 0 {
      return BakeKeyboardAvoidanceLogic.computeOverlap(
        keyboardMinYInView: modal.convert(windowRect, from: nil).minY,
        referenceMaxY: modal.bounds.maxY
      )
    }
    return BakeKeyboardAvoidanceLogic.computeOverlap(
      keyboardMinYInView: convert(windowRect, from: nil).minY,
      referenceMaxY: bounds.height > 0 ? bounds.maxY : viewportSize.height
    )
  }

  /// A `<Modal>` opened or closed under a keyboard that stays, so UIKit may post nothing. As on Android
  /// (`reportKeyboardAtRest()`), a new height is one `didShow`; a keyboard that moves goes on to it.
  func reportKeyboardAfterModalChange() {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.reportKeyboardAfterModalChange() }
      return
    }
    guard let rect = keyboardWindowRect else { return }
    let overlap = coveredByKeyboard(rect)
    keyboardOverlap = overlap
    if keyboardLink != nil {
      driveKeyboardTransition(to: overlap, duration: keyboardAnimation.duration)
      return
    }
    guard abs(overlap - keyboardCurrentRenderedH) >= 0.5 else { return }
    keyboardAnimTargetH = overlap
    keyboardCurrentRenderedH = overlap
    let shown = overlap > 0.5
    emitKeyboardEvent(BakeKeyboardEventSpec(
      state: shown ? "didShow" : "didHide",
      height: overlap,
      targetHeight: overlap,
      progress: shown ? 1 : 0,
      durationMs: 0
    ))
  }

  func handleKeyboardFrameChange(kbScreenRect: CGRect, duration: Double, curve: UInt = 7) {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in
        self?.handleKeyboardFrameChange(kbScreenRect: kbScreenRect, duration: duration, curve: curve)
      }
      return
    }
    BakeFocusProbe.log("keyboard frame \(kbScreenRect)")
    keyboardWindowRect = kbScreenRect
    let overlap = coveredByKeyboard(kbScreenRect)
    keyboardOverlap = overlap
    keyboardAnimation = (duration, UIView.AnimationOptions(rawValue: curve << 16))
    driveKeyboardTransition(to: overlap, duration: duration)
  }

  func handleKeyboardWillHide() {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.handleKeyboardWillHide() }
      return
    }
    BakeFocusProbe.log("keyboard hides")
    let duration = keyboardAnimation.0
    keyboardWindowRect = nil
    keyboardOverlap = 0
    driveKeyboardTransition(to: 0, duration: duration)
  }
}
#endif
