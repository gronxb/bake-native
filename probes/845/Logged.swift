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
      let observed = bake_native_doc_keyboard(
        doc, Double(spec.height), Double(spec.targetHeight), Double(self.cssSafeInsets().bottom),
        spec.progress, spec.durationMs, phase, visible
      )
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
        let sp = (motion as? CASpringAnimation).map { "settling \($0.settlingDuration) k \($0.stiffness) c \($0.damping)" } ?? "-"
        NSLog("KBLOG add notified %.4f curve %lu from %.2f to %.2f %@ duration %.4f offset %.4f %@", duration, keyboardAnimation.curve.rawValue >> 16, startH, targetH, String(describing: type(of: motion)), motion.duration, motion.timeOffset, sp)
      }
    }
    let tick = { [weak self] (elapsed: TimeInterval) in
      guard let self else { return }
      var presentationY: CGFloat? = nil
      if animated && elapsed < duration {
        guard let layer = self.keyboardMotion.layer.presentation() else { return }
        presentationY = layer.position.y
        let real = self.keyboardMotion.layer.animation(forKey: "position")
        NSLog("KBLOG tick elapsed %.4f now %.4f y %.3f begin %.4f has %d", elapsed, CACurrentMediaTime() - start, layer.position.y, (real?.beginTime ?? 0) - start, real == nil ? 0 : 1)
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
        NSLog("KBLOG done elapsed %.4f now %.4f", elapsed, CACurrentMediaTime() - start)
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
    keyboardAnimation = (duration, UIView.AnimationOptions(rawValue: curve << 16))
    driveKeyboardTransition(to: overlap, duration: duration)
  }

  func handleKeyboardWillHide() {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.handleKeyboardWillHide() }
      return
    }
    let duration = keyboardAnimation.0
    keyboardOverlap = 0
    driveKeyboardTransition(to: 0, duration: duration)
  }
}
#endif
