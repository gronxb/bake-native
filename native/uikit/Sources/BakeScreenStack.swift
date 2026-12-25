#if canImport(UIKit)
import UIKit

@MainActor
final class BakePageController: UIViewController {
  private let viewport = UIView()
  private weak var root: BakeNativeRootView?
  var isRightToLeft: Bool { root?.locale.isRightToLeft ?? false }
  var key: String?
  var hidesTabBar = false
  var suppressesAnimation = false
  var entered: (() -> Void)?
  var popped: (() -> Void)?
  var animator: ((UINavigationController.Operation, UIViewController, UIViewController) -> (any UIViewControllerAnimatedTransitioning)?)?
  var pendingReplaceAnimator: ((UIViewController, UIViewController) -> (any UIViewControllerAnimatedTransitioning)?)?

  private weak var header: BakeHeaderView?
  private(set) var appliedSpec: BakeHeaderSpec?
  private var appliedStyle: BakeBarStyle = .system
  private var appliedEnvDark: UInt8?
  /// What this page's bar was last made for, and how it looks. Nil before the first header sync.
  private var synced: BakePageBarInputs?
  private(set) var look: BakeBarLook?
  /// Whether text over this page needs light colors.
  var pageIsDark: Bool? { look?.pageIsDark }
  private(set) weak var pageView: UIView?
  private var backgroundArgb: UInt32?
  /// The bar this page gets, known before the push puts the page under it.
  private weak var bar: UINavigationBar?
  private var originalLargeTitles = false
  private var originalHidden = false

  func install(_ page: UIView, from root: BakeNativeRootView, in nav: UINavigationController) {
    self.root = root
    root.locale.applyDirection(to: self)
    view.isMultipleTouchEnabled = true
    viewport.isMultipleTouchEnabled = true
    viewport.frame = CGRect(origin: root.pageViewportOrigin, size: page.bounds.size)
    view.addSubview(viewport)
    viewport.addSubview(page)
    pageView = page
    // The first page of a tab is the tab's own page; every later one is pushed over another.
    if nav.topViewController != nil { root.setOnOwnScreen(page) }
    bar = nav.navigationBar
    originalLargeTitles = nav.navigationBar.prefersLargeTitles
    originalHidden = nav.isNavigationBarHidden
    syncHeader()
  }

  // UIKit animates the two navigation items, including an interactive pop that reverses.
  func syncHeader() {
    guard let root else { return }
    let next = root.findHeaderView(in: viewport)
    let inputs = BakePageBarInputs(
      look: root.lookInputs, header: next?.specNumber ?? 0,
      navBarIsHidden: navigationController?.isNavigationBarHidden,
      barIsAtTop: bar.map { BakeHostBar.reachesWindowTop($0) } ?? false
    )
    guard inputs != synced else { return }
    synced = inputs
    let look = root.barLook(
      over: pageView, spec: next?.spec, on: self, in: next == nil && originalHidden ? nil : bar
    )
    self.look = look
    let style = look.style
    // iOS 26 blurs the page under the bar into this color, and the title stands on it.
    if look.pageArgb == 0 {
      let hosts = root.backgroundColor ?? .systemBackground
      if view.backgroundColor != hosts { view.backgroundColor = hosts }
    } else if look.pageArgb != backgroundArgb {
      view.backgroundColor = bakeColor(look.pageArgb)
    }
    backgroundArgb = look.pageArgb
    let statusBarStyle: UIStatusBarStyle = look.statusBarIsDark ? .lightContent : .darkContent
    if statusBarStyle != statusStyle {
      statusStyle = statusBarStyle
      setNeedsStatusBarAppearanceUpdate()
    }
    guard next !== header || next?.spec != appliedSpec || style != appliedStyle
      || root.lastEnvDark != appliedEnvDark
    else { return }
    header = next
    appliedSpec = next?.spec
    appliedStyle = style
    appliedEnvDark = root.lastEnvDark
    if let next, let spec = appliedSpec {
      next.hostedExternally = true
      root.applyHeader(spec, from: next, to: self, in: bar, style: style)
    } else {
      navigationItem.title = nil
      navigationItem.titleView = nil
      if #available(iOS 26.0, *) { navigationItem.subtitle = nil }
      navigationItem.leftBarButtonItems = nil
      navigationItem.rightBarButtonItems = nil
      navigationItem.backButtonTitle = nil
      navigationItem.largeTitleDisplayMode = .automatic
      let hostKeepsItsBar = !root.syncsHostSystemChrome && BakeHostBar.isStyled(navigationItem, in: bar)
      BakeNativeRootView.setPlainBar(
        hostKeepsItsBar ? .system : style, tint: root.hostTint(of: bar, over: style), on: navigationItem
      )
    }
    if navigationController?.topViewController === self {
      updateBar(animated: false)
    }
  }

  private var statusStyle: UIStatusBarStyle = .default
  override var preferredStatusBarStyle: UIStatusBarStyle { statusStyle }

  /// Puts what this page asks for on the shared bar, or, when it leaves, what stands there without it.
  private func updateBar(isLeaving: Bool = false, animated: Bool) {
    guard let nav = navigationController else { return }
    let spec = isLeaving ? nil : appliedSpec
    let hidden = spec?.hidden ?? originalHidden
    let tint = isLeaving
      ? root?.ownPageTint(in: nav, barVisible: !hidden)
      : root?.barTint(spec, over: look?.style ?? .system, barVisible: !hidden)
    BakeHostBar.setTint(tint, on: nav.navigationBar)
    nav.navigationBar.prefersLargeTitles = originalLargeTitles || spec?.largeTitle == true
    if nav.isNavigationBarHidden != hidden { nav.setNavigationBarHidden(hidden, animated: animated) }
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    view.accessibilityElementsHidden = false
    root?.readHostBarAgain()
    syncHeader()
    updateBar(animated: animated)
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    view.accessibilityElementsHidden = true
    if let tc = transitionCoordinator {
      tc.animate(alongsideTransition: nil) { [weak self] ctx in
        if ctx.isCancelled { self?.view.accessibilityElementsHidden = false }
      }
    }
    if isMovingFromParent {
      updateBar(isLeaving: true, animated: animated)
      root?.paintAroundOwnPageIfSeen()
    }
  }

  /// The root under this page is out of the window, where UIKit tells it nothing of a system switch.
  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
      root?.handleEnvironmentColorAppearanceChange()
    }
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    view.setNeedsLayout()
    root?.syncSafeAreaFromHostedPage()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    // UIKit sizes the transition surface. The renderer still owns the page's CSS box.
    let insets = root?.ignoresSafeArea == true ? .zero : view.safeAreaInsets
    viewport.frame = view.bounds.inset(by: UIEdgeInsets(top: insets.top, left: insets.left, bottom: 0, right: insets.right))
    root?.layoutHostedTabBar(in: view)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    view.accessibilityElementsHidden = false
    pendingReplaceAnimator = nil
    syncTabBarOwnership()
    entered?()
    entered = nil
  }

  func syncTabBarOwnership() {
    guard let root, let nav = navigationController, nav.topViewController === self, root.isActiveTabNavigation(nav) else { return }
    if hidesTabBar {
      let host = nav.viewControllers.reversed().first { ($0 as? BakePageController)?.hidesTabBar == false }
      root.setTabBarHostView(host?.view)
    } else {
      root.setTabBarHostView(nil)
    }
  }

  override func didMove(toParent parent: UIViewController?) {
    super.didMove(toParent: parent)
    if parent == nil {
      popped?()
      popped = nil
    }
  }
}

@MainActor
final class BakeScreenStack {
  private weak var root: BakeNativeRootView?
  private weak var owner: UIViewController?
  private var pending: Enter?
  private var pendingPop = false
  private var waitingForTransition = false
  private var tabs: BakeTabStacks?
  private var interactivePop: BakeScreenInteractivePop?
  var hostsTabs: Bool { tabs?.isMounted == true }
  /// The pushed page the user sees; nil while that is the root's own.
  var frontPage: BakePageController? {
    (tabs?.activeNavigation ?? owner?.navigationController)?.topViewController as? BakePageController
  }
  private let templates: [String: BakeScreenTemplate]

  private final class Enter {
    let key: String
    let template: BakeScreenTemplate
    let context: [String: Any]
    let isReplace: Bool
    var held: Bool

    init(key: String, template: BakeScreenTemplate, context: [String: Any], isReplace: Bool = false) {
      self.key = key
      self.template = template
      self.context = context
      self.isReplace = isReplace
      held = context["postpone"] as? Bool == true
    }
  }

  init(root: BakeNativeRootView, owner: UIViewController, templates: [String: BakeScreenTemplate], embedded: Bool = false) {
    self.root = root
    self.owner = owner
    self.templates = BakeScreenTemplate.builtIns.merging(templates) { _, custom in custom }
    if embedded { return }
    tabs = BakeTabStacks(root: root, owner: owner, templates: templates)
    root.registerModule("BakeNativeScreen") { [weak self] method, args in
      self?.call(method, args)
    }
  }

  func activeInteractionController(for nav: UINavigationController) -> (any UIViewControllerInteractiveTransitioning)? {
    if owner?.navigationController === nav, let active = interactivePop?.interactionController {
      return active
    }
    return tabs?.stack(for: nav)?.activeInteractionController(for: nav)
  }

  func detachInteractivePop() {
    interactivePop?.detach()
    interactivePop = nil
  }

  private func ensureInteractivePop(on nav: UINavigationController, root: BakeNativeRootView) {
    guard interactivePop == nil, nav.delegate === root else { return }
    interactivePop = BakeScreenInteractivePop(navigationController: nav, root: root)
  }

  func call(_ method: String, _ args: [Any]) -> Any? {
    if method == "stack" { return tabs?.call(args) }
    if let child = tabs?.activeStack, method == "postponeEnterTransition" || method == "startPostponedEnterTransition" {
      return child.call(method, args)
    }
    guard let owner, let nav = owner.navigationController else { return false }
    switch method {
    case "push", "replace":
      guard pending == nil, args.count == 3,
            let key = args[0] as? String else { return false }
      pendingPop = false
      let context = (args[2] as? [String: Any])?["context"] as? [String: Any]
      let name = args[1] as? String ?? "default"
      let enter = Enter(
        key: key,
        template: templates[name] ?? templates["default"] ?? .configure { _, _, _, _ in },
        context: context ?? [:],
        isReplace: method == "replace"
      )
      pending = enter
      DispatchQueue.main.async { [weak self] in self?.mount() }
      DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak enter] in
        guard let self, let enter, self.pending === enter else { return }
        enter.held = false
        self.mount()
        if self.pending === enter { self.cancel() }
      }
      return true
    case "postponeEnterTransition": pending?.held = true
    case "startPostponedEnterTransition":
      pending?.held = false
      DispatchQueue.main.async { [weak self] in self?.mount() }
    case "pop":
      if pending != nil { cancel() }
      else {
        guard nav.topViewController !== owner else { return false }
        if nav.transitionCoordinator != nil {
          pendingPop = true
          scheduleAfterTransition(nav)
          return true
        }
        let animated = !((nav.topViewController as? BakePageController)?.suppressesAnimation ?? false)
        return nav.popViewController(animated: animated) != nil
      }
    case "reset":
      pending = nil
      pendingPop = false
      nav.popToViewController(owner, animated: false)
      (nav.topViewController as? BakePageController)?.syncTabBarOwnership()
    default: break
    }
    return nil
  }

  func isActiveTabNavigation(_ nav: UINavigationController?) -> Bool {
    guard let nav else { return false }
    if let tabs, tabs.isMounted { return tabs.activeNavigation === nav }
    return owner?.navigationController === nav
  }

  func removeTabs() {
    interactivePop?.detach()
    interactivePop = nil
    tabs?.removeAll()
  }

  private func cancel() {
    guard let enter = pending else { return }
    pending = nil
    DispatchQueue.main.async { [weak root] in root?.sendEvent("BakeNativeScreen.popped", payload: enter.key) }
  }

  // A postponed page must never paint over the source while its image is loading.
  // Detach in the rendering transaction, before the deferred navigation push.
  func detachPendingPage() {
    tabs?.detachPendingPages()
    guard let enter = pending else { return }
    guard let page = root?.transitionSource(id: enter.key) else { return }
    root?.setOnOwnScreen(page)
    page.removeFromSuperview()
  }

  private func scheduleAfterTransition(_ nav: UINavigationController) {
    guard !waitingForTransition, let tc = nav.transitionCoordinator else { return }
    waitingForTransition = true
    tc.animate(alongsideTransition: nil) { [weak self] _ in
      DispatchQueue.main.async { self?.resumeAfterTransition() }
    }
  }

  private func resumeAfterTransition() {
    waitingForTransition = false
    guard let owner, let nav = owner.navigationController else {
      pendingPop = false
      return
    }
    if nav.transitionCoordinator != nil {
      scheduleAfterTransition(nav)
      return
    }
    if pendingPop {
      pendingPop = false
      guard nav.topViewController !== owner else { return }
      let animated = !((nav.topViewController as? BakePageController)?.suppressesAnimation ?? false)
      _ = nav.popViewController(animated: animated)
      return
    }
    mount()
  }

  func mount() {
    tabs?.mount()
    guard let root, let nav = owner?.navigationController else { return }
    if let page = nav.topViewController as? BakePageController { page.syncHeader() }
    guard let enter = pending, let page = root.transitionSource(id: enter.key) else { return }
    page.removeFromSuperview()
    guard !enter.held, !page.bounds.isEmpty else { return }
    if nav.transitionCoordinator != nil {
      scheduleAfterTransition(nav)
      return
    }
    pending = nil
    let destination = BakePageController()
    destination.key = enter.key
    destination.hidesTabBar = enter.context["hideTabBar"] as? Bool == true
    destination.install(page, from: root, in: nav)
    destination.entered = { [weak root] in
      DispatchQueue.main.async { root?.sendEvent("BakeNativeScreen.entered", payload: enter.key) }
    }
    destination.popped = { [weak nav, weak root] in
      if let nav, nav.transitionCoordinator == nil {
        (nav.topViewController as? BakePageController)?.syncTabBarOwnership()
      }
      DispatchQueue.main.async { root?.sendEvent("BakeNativeScreen.popped", payload: enter.key) }
    }
    let fromVC = nav.topViewController
    switch enter.template {
    case .configure(let configure):
      if let fromVC { configure(root, fromVC, destination, enter.context) }
    case .animator(let make):
      // Only attach a custom animator (and interactive pop driver) when the template actually
      // produces an animator for this context; malformed options return nil and fall back to UIKit.
      let resolves = fromVC.map {
        make(.push, $0, destination, enter.context) != nil || make(.pop, destination, $0, enter.context) != nil
      } ?? true
      if resolves {
        destination.animator = { operation, from, to in make(operation, from, to, enter.context) }
        if nav.delegate == nil { nav.delegate = root }
        ensureInteractivePop(on: nav, root: root)
      }
    }
    let atomicReplace = enter.isReplace && nav.viewControllers.count > 1 && nav.topViewController !== owner
    if root.isActiveTabNavigation(nav) {
      let hostCandidate: BakePageController? = atomicReplace
        ? (nav.viewControllers.dropLast().last as? BakePageController)
        : (nav.topViewController as? BakePageController)
      let outgoing = nav.topViewController as? BakePageController
      if destination.hidesTabBar {
        if hostCandidate?.hidesTabBar != true, let hostView = hostCandidate?.view {
          root.setTabBarHostView(hostView)
        }
      } else if outgoing?.hidesTabBar == true {
        root.setTabBarHostView(destination.view)
      }
    }
    if atomicReplace {
      let outgoing = nav.topViewController as? BakePageController
      let replaceAnimation = enter.context["replaceAnimation"] as? String ?? "pop"
      if let outgoingKey = outgoing?.key {
        outgoing?.popped = { [weak root] in
          DispatchQueue.main.async { root?.sendEvent("BakeNativeScreen.popped", payload: outgoingKey) }
        }
      } else {
        outgoing?.popped = nil
      }
      let animated: Bool
      if replaceAnimation == "push" {
        animated = !destination.suppressesAnimation
        if animated, let makePush = destination.animator {
          destination.pendingReplaceAnimator = { from, to in makePush(.push, from, to) }
          if nav.delegate == nil { nav.delegate = root }
        }
      } else {
        animated = !(outgoing?.suppressesAnimation ?? destination.suppressesAnimation)
        if animated {
          if let makePop = outgoing?.animator {
            destination.pendingReplaceAnimator = { from, to in makePop(.pop, from, to) }
          } else {
            // `setViewControllers` always invokes UIKit with `.push`; supply an explicit default
            // pop animator so `replaceAnimation: 'pop'` over a `'default'` screen plays a pop.
            destination.pendingReplaceAnimator = { _, _ in
              BakeScreenTimelineAnimator(timeline: BakeScreenAnimationPresets.defaultIosPopTimeline())
            }
          }
          if nav.delegate == nil { nav.delegate = root }
        }
      }
      var vcs = nav.viewControllers
      if !vcs.isEmpty {
        vcs[vcs.count - 1] = destination
        nav.setViewControllers(vcs, animated: animated)
      }
      destination.pendingReplaceAnimator = nil
    } else {
      nav.pushViewController(destination, animated: !destination.suppressesAnimation)
    }
  }
}

extension BakeNativeRootView: UINavigationControllerDelegate {
  /// Hosts that already have a navigation delegate can forward this method here.
  public func navigationController(
    _ navigationController: UINavigationController,
    animationControllerFor operation: UINavigationController.Operation,
    from fromVC: UIViewController, to toVC: UIViewController
  ) -> (any UIViewControllerAnimatedTransitioning)? {
    if let toPage = toVC as? BakePageController, let replaceAnim = toPage.pendingReplaceAnimator {
      toPage.pendingReplaceAnimator = nil
      return replaceAnim(fromVC, toVC)
    }
    let page = (operation == .push ? toVC : fromVC) as? BakePageController
    return page?.animator?(operation, fromVC, toVC)
  }

  /// Hosts that already have a navigation delegate can forward this method here.
  public func navigationController(
    _ navigationController: UINavigationController,
    interactionControllerFor animationController: any UIViewControllerAnimatedTransitioning
  ) -> (any UIViewControllerInteractiveTransitioning)? {
    screenStack?.activeInteractionController(for: navigationController)
  }
}
#endif
