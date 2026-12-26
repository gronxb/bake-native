#if canImport(UIKit)
import UIKit

/// UIKit `UIViewControllerAnimatedTransitioning` executing an RNS v5 `BakeScreenTransitionTimeline`.
///
/// Uses `UIViewPropertyAnimator` + dense linear keyframes evaluated from the exact mathematical
/// easing curves so multi-track staggered timings, Material 3 curves, dim scrims, and interactive
/// edge-swipe scrubbing via `UIPercentDrivenInteractiveTransition` all work identically to Android.
@MainActor
final class BakeScreenTimelineAnimator: NSObject, UIViewControllerAnimatedTransitioning {
  private let timeline: BakeScreenTransitionTimeline
  private var activeAnimator: UIViewPropertyAnimator?

  init(timeline: BakeScreenTransitionTimeline) {
    self.timeline = timeline
    super.init()
  }

  func transitionDuration(using transitionContext: (any UIViewControllerContextTransitioning)?) -> TimeInterval {
    timeline.durationMs / 1000.0
  }

  func animateTransition(using transitionContext: any UIViewControllerContextTransitioning) {
    let animator = activeAnimator ?? buildAnimator(using: transitionContext)
    animator.startAnimation()
  }

  func interruptibleAnimator(
    using transitionContext: any UIViewControllerContextTransitioning
  ) -> any UIViewImplicitlyAnimating {
    if let activeAnimator { return activeAnimator }
    return buildAnimator(using: transitionContext)
  }

  func animationEnded(_ transitionCompleted: Bool) {
    activeAnimator = nil
  }

  private func buildAnimator(using ctx: any UIViewControllerContextTransitioning) -> UIViewPropertyAnimator {
    let container = ctx.containerView
    guard let fromVC = ctx.viewController(forKey: .from),
          let toVC = ctx.viewController(forKey: .to),
          let fromView = ctx.view(forKey: .from) ?? fromVC.view,
          let toView = ctx.view(forKey: .to) ?? toVC.view else {
      let noop = UIViewPropertyAnimator(duration: 0, curve: .linear)
      noop.addCompletion { _ in ctx.completeTransition(!ctx.transitionWasCancelled) }
      activeAnimator = noop
      return noop
    }

    toView.frame = ctx.finalFrame(for: toVC)

    if fromView.superview === container {
      switch timeline.exitZOrder {
      case .under:
        container.insertSubview(toView, aboveSubview: fromView)
      case .over:
        container.insertSubview(toView, belowSubview: fromView)
      }
    } else {
      container.addSubview(toView)
    }

    let width = Double(container.bounds.width > 0 ? container.bounds.width : toView.bounds.width)
    let height = Double(container.bounds.height > 0 ? container.bounds.height : toView.bounds.height)
    // From the language of the page's root: the container may belong to an embedding app.
    let page = [ctx.viewController(forKey: .to), ctx.viewController(forKey: .from)].lazy.compactMap { $0 as? BakePageController }.first
    let isRTL = page?.isRightToLeft ?? false
    let rawDuration = transitionDuration(using: ctx)
    let duration = (rawDuration.isFinite && rawDuration > 0) ? rawDuration : 0.001
    let totalMs = max(timeline.durationMs, 1)
    let eased = !ctx.isInteractive

    let enterScrim = attachScrimIfNeeded(for: timeline.enter, to: toView)
    let exitScrim = attachScrimIfNeeded(for: timeline.exit, to: fromView)

    let fromWasInteractive = fromView.isUserInteractionEnabled
    let fromWasA11yHidden = fromView.accessibilityElementsHidden
    fromView.isUserInteractionEnabled = false
    fromView.accessibilityElementsHidden = true

    // Apply t = 0 state immediately so entering views with delayed alpha never flash at frame 0.
    Self.apply(timeline.enter, timeMs: 0, eased: eased, width: width, height: height, isRTL: isRTL, view: toView, scrim: enterScrim)
    Self.apply(timeline.exit, timeMs: 0, eased: eased, width: width, height: height, isRTL: isRTL, view: fromView, scrim: exitScrim)

    let steps = max(16, min(90, Int(ceil(duration * 60.0))))
    let animator = UIViewPropertyAnimator(duration: duration, curve: .linear) { [timeline] in
      UIView.animateKeyframes(withDuration: duration, delay: 0, options: [.calculationModeLinear]) {
        for step in 1...steps {
          let prevFrac = Double(step - 1) / Double(steps)
          let frac = Double(step) / Double(steps)
          let timeMs = frac * totalMs
          UIView.addKeyframe(withRelativeStartTime: prevFrac, relativeDuration: 1.0 / Double(steps)) {
            Self.apply(timeline.enter, timeMs: timeMs, eased: eased, width: width, height: height, isRTL: isRTL, view: toView, scrim: enterScrim)
            Self.apply(timeline.exit, timeMs: timeMs, eased: eased, width: width, height: height, isRTL: isRTL, view: fromView, scrim: exitScrim)
          }
        }
      }
    }

    animator.addCompletion { _ in
      fromView.transform = .identity
      fromView.alpha = 1
      fromView.isUserInteractionEnabled = fromWasInteractive
      fromView.accessibilityElementsHidden = fromWasA11yHidden
      toView.transform = .identity
      toView.alpha = 1
      enterScrim?.removeFromSuperview()
      exitScrim?.removeFromSuperview()
      let cancelled = ctx.transitionWasCancelled
      if cancelled {
        toView.removeFromSuperview()
      }
      ctx.completeTransition(!cancelled)
    }

    activeAnimator = animator
    return animator
  }

  private func attachScrimIfNeeded(for side: BakeScreenTimeline, to host: UIView) -> UIView? {
    guard side.tracks.contains(where: { if case .dim = $0 { return true }; return false }) else { return nil }
    let scrim = UIView(frame: host.bounds)
    scrim.backgroundColor = .black
    scrim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrim.isUserInteractionEnabled = false
    scrim.alpha = 0
    host.addSubview(scrim)
    return scrim
  }

  private static func apply(
    _ side: BakeScreenTimeline,
    timeMs: Double,
    eased: Bool,
    width: Double,
    height: Double,
    isRTL: Bool,
    view: UIView,
    scrim: UIView?
  ) {
    var tx: CGFloat = 0
    var ty: CGFloat = 0
    var scale: CGFloat = 1
    var hasTransform = false
    for track in side.tracks {
      let progress = track.timing.progress(at: timeMs)
      let factor = eased ? track.timing.easing.evaluate(progress) : progress
      switch track {
      case .translate(let axis, let from, let to, _):
        let fromPt = from.resolve(axis: axis, containerWidth: width, containerHeight: height, isRTL: isRTL)
        let toPt = to.resolve(axis: axis, containerWidth: width, containerHeight: height, isRTL: isRTL)
        let value = CGFloat(fromPt + (toPt - fromPt) * factor)
        switch axis {
        case .x, .logicalX: tx = value
        case .y: ty = value
        }
        hasTransform = true
      case .property(let prop, let from, let to, _):
        let value = CGFloat(from + (to - from) * factor)
        switch prop {
        case .opacity: view.alpha = value
        case .scale:
          scale = value
          hasTransform = true
        }
      case .dim(let from, let to, _):
        scrim?.alpha = CGFloat(from + (to - from) * factor)
      }
    }
    if hasTransform {
      var transform = CGAffineTransform(translationX: tx, y: ty)
      if scale != 1 {
        transform = transform.scaledBy(x: scale, y: scale)
      }
      view.transform = transform
    }
  }
}

/// Interactive left-edge swipe back driver for custom RNS v5 animated `BakePageController` screens.
///
/// UIKit's built-in `interactivePopGestureRecognizer` does not drive custom `animationControllerFor`
/// transitions automatically. Installing this edge-pan recognizer restores 1:1 interactive back
/// scrubbing on every RNS v5 preset while leaving UIKit's native swipe untouched on `default` pages.
///
/// On a page with `preventDismiss` it takes every swipe that would go back, pops nothing, and tells the app.
@MainActor
final class BakeScreenInteractivePop: UIPanGestureRecognizer, UIGestureRecognizerDelegate {
  private weak var navigationController: UINavigationController?
  private weak var root: BakeNativeRootView?
  private(set) var interactionController: UIPercentDrivenInteractiveTransition?
  private var actionTrampoline: BakeNativeTargetAction?
  private var touchDownX: CGFloat?
  private weak var touchDownView: UIView?
  /// UIKit's gestures that this touch turned off, because they would remove a protected page.
  private var turnedOff: [UIGestureRecognizer] = []
  /// Whether the app has heard of this touch as a try to leave.
  private var told = false

  init(navigationController: UINavigationController, root: BakeNativeRootView) {
    self.navigationController = navigationController
    self.root = root
    super.init(target: nil, action: nil)
    maximumNumberOfTouches = 1
    delegate = self
    let trampoline = BakeNativeTargetAction { [weak self] sender in
      if let pan = sender as? UIPanGestureRecognizer {
        self?.handleEdgePan(pan)
      }
    }
    actionTrampoline = trampoline
    addTarget(trampoline, action: BakeNativeTargetAction.selector)
    navigationController.view.addGestureRecognizer(self)
    navigationController.interactivePopGestureRecognizer?.require(toFail: self)
    if #available(iOS 26.0, *) {
      navigationController.interactiveContentPopGestureRecognizer?.require(toFail: self)
    }
  }

  func detach() {
    view?.removeGestureRecognizer(self)
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = touches.first,
          let hostView = navigationController?.view else {
      state = .failed
      return
    }
    let startX = touch.location(in: hostView).x
    if touchDownX == nil { told = false }
    touchDownX = startX
    touchDownView = touch.view
    if let page = protectedPage {
      let theirs = navigationController?.backGestures.filter(\.isEnabled) ?? []
      let tries = navigationController?.transitionCoordinator == nil && isBackSwipe(
        from: page, startX: startX, hitView: touch.view, in: hostView, over: theirs)
      turnedOff += theirs
      for gesture in theirs { gesture.isEnabled = false }
      guard tries else {
        state = .failed
        return
      }
      super.touchesBegan(touches, with: event)
      return
    }
    guard wouldTake(touch) else {
      state = .failed
      return
    }
    super.touchesBegan(touches, with: event)
  }

  override func reset() {
    touchDownX = nil
    touchDownView = nil
    for gesture in turnedOff { gesture.isEnabled = true }
    turnedOff = []
    super.reset()
  }

  func handlesPage(_ page: BakePageController) -> Bool { root.map(page.isPage(of:)) ?? false }

  /// True for the first gesture that asks to tell the app about the current touch.
  func claimTouch() -> Bool {
    defer { told = true }
    return !told
  }

  /// The top page of this root's stack, when no native back may remove it. A page of the host above it is not asked.
  private var protectedPage: BakePageController? {
    guard let root, let page = navigationController?.topViewController as? BakePageController,
          page.preventsDismiss, page.isPage(of: root) else { return nil }
    return page
  }

  /// Whether one of UIKit's gestures, or ours, would take this touch as a swipe back.
  private func isBackSwipe(
    from page: BakePageController, startX: CGFloat, hitView: UIView?, in hostView: UIView, over theirs: [UIGestureRecognizer]
  ) -> Bool {
    if let hitView, !bakeEffectiveTouchActionAxes(from: hitView, stopAt: hostView).allowX { return false }
    let inEdge = BakeEdgeSwipe.startsInZone(
      startX, of: hostView.bounds.width, isRightToLeft: root?.locale.isRightToLeft ?? false)
    let edge = navigationController?.interactivePopGestureRecognizer
    let oursWould = page.animator != nil && navigationController?.delegate === root
    if inEdge, oursWould || theirs.contains(where: { $0 === edge }) { return true }
    // The swipe over the whole page (iOS 26) leaves a horizontal scroller its own.
    return theirs.contains { $0 !== edge } && !Self.ownsHorizontalDrag(hitView, stopAt: hostView)
  }

  private static func ownsHorizontalDrag(_ hitView: UIView?, stopAt hostView: UIView) -> Bool {
    var current = hitView
    while let view = current, view !== hostView {
      if let scroll = view as? UIScrollView, scroll.isScrollEnabled,
         scroll.contentSize.width > scroll.bounds.width + 0.5 { return true }
      if view is UISlider || view is UISwitch || view is UISegmentedControl { return true }
      current = view.superview
    }
    return false
  }

  /// Whether a touch that begins here can become the way back of a page with an animation of ours.
  func wouldTake(_ touch: UITouch) -> Bool {
    guard let hostView = navigationController?.view else { return false }
    return isEligibleTouch(startX: touch.location(in: hostView).x, hitView: touch.view, in: hostView)
  }

  private func isEligibleTouch(startX: CGFloat, hitView: UIView?, in hostView: UIView) -> Bool {
    guard let nav = navigationController,
          let root,
          nav.delegate === root,
          nav.viewControllers.count > 1,
          nav.transitionCoordinator == nil,
          let top = nav.topViewController as? BakePageController,
          top.animator != nil,
          !top.suppressesAnimation else {
      return false
    }
    guard BakeEdgeSwipe.startsInZone(startX, of: hostView.bounds.width, isRightToLeft: root.locale.isRightToLeft)
    else { return false }
    if let hit = hitView {
      if !bakeEffectiveTouchActionAxes(from: hit, stopAt: hostView).allowX {
        return false
      }
      if Self.ownsHorizontalDrag(hit, stopAt: hostView) { return false }
    }
    return true
  }

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === self, let hostView = navigationController?.view else {
      return false
    }
    let startX = touchDownX ?? location(in: hostView).x
    // `touchesBegan` has already judged a touch on a protected page.
    guard protectedPage != nil || isEligibleTouch(startX: startX, hitView: touchDownView, in: hostView) else {
      return false
    }
    return BakeEdgeSwipe.goesBack(velocity(in: hostView), isRightToLeft: root?.locale.isRightToLeft ?? false)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    gestureRecognizer === self && otherGestureRecognizer !== self && otherGestureRecognizer is UIPanGestureRecognizer
  }

  func handleEdgePan(_ gesture: UIPanGestureRecognizer) {
    guard let nav = navigationController, let hostView = nav.view else { return }
    let width = max(hostView.bounds.width, 1)
    let isRTL = root?.locale.isRightToLeft ?? false
    let translationX = gesture.translation(in: hostView).x
    let velocityX = gesture.velocity(in: hostView).x
    let signedDx = isRTL ? -translationX : translationX
    let signedVx = isRTL ? -velocityX : velocityX
    let progress = min(max(signedDx / width, 0), 1)

    switch gesture.state {
    case .began:
      if protectedPage?.preventGesture(in: nav) == true { return }
      guard nav.viewControllers.count > 1, nav.transitionCoordinator == nil else { return }
      let interactive = UIPercentDrivenInteractiveTransition()
      interactive.completionCurve = .easeOut
      interactionController = interactive
      if nav.popViewController(animated: true) == nil {
        interactionController = nil
      }
    case .changed:
      interactionController?.update(progress)
    case .ended:
      let shouldFinish = progress > 0.35 || signedVx > 500
      if shouldFinish {
        interactionController?.finish()
      } else {
        interactionController?.cancel()
      }
      interactionController = nil
    case .cancelled, .failed:
      interactionController?.cancel()
      interactionController = nil
    default:
      break
    }
  }
}
#endif
