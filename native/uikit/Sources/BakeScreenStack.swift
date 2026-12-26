#if canImport(UIKit)
import UIKit

@MainActor
final class BakePageController: UIViewController {
  private let viewport = UIView()
  private weak var root: BakeNativeRootView?
  var isRightToLeft: Bool { root?.locale.isRightToLeft ?? false }
  var key: String?
  var hidesTabBar = false
  /// The page is outside the root, so a bar in it cannot be at the bottom of the root.
  var showsOwnTabBar = false
  private weak var tabBar: BakeTabBarView?
  var suppressesAnimation = false
  var entered: (() -> Void)?
  var popped: (() -> Void)?
  /// The user tried to leave this page, and `preventsDismiss` kept it.
  var prevented: (() -> Void)?
  var preventsDismiss = false
  /// The stack that shows this page and the page under it, for `releaseBackButtons`.
  weak var stack: UINavigationController?
  weak var below: UIViewController?
  var animator: ((UINavigationController.Operation, UIViewController, UIViewController) -> (any UIViewControllerAnimatedTransitioning)?)?
  var pendingReplaceAnimator: ((UIViewController, UIViewController) -> (any UIViewControllerAnimatedTransitioning)?)?

  private weak var header: BakeHeaderView?
  private var appliedSpec: BakeHeaderSpec?
  private var originalTint: UIColor?
  private var originalLargeTitles = false
  private var originalHidden = false

  func install(_ page: UIView, from root: BakeNativeRootView, in nav: UINavigationController) {
    self.root = root
    root.locale.applyDirection(to: self)
    view.isMultipleTouchEnabled = true
    viewport.isMultipleTouchEnabled = true
    view.backgroundColor = root.backgroundColor ?? .systemBackground
    viewport.frame = CGRect(origin: root.pageViewportOrigin, size: page.bounds.size)
    view.addSubview(viewport)
    viewport.addSubview(page)
    originalTint = nav.navigationBar.tintColor
    originalLargeTitles = nav.navigationBar.prefersLargeTitles
    originalHidden = nav.isNavigationBarHidden
    syncHeader()
  }

  // UIKit animates the two navigation items, including an interactive pop that reverses.
  func syncHeader() {
    guard let root else { return }
    let next = root.findHeaderView(in: viewport)
    guard next !== header || next?.spec != appliedSpec else { return }
    header = next
    appliedSpec = next?.spec
    if let next, let spec = appliedSpec {
      next.hostedExternally = true
      root.applyHeader(spec, from: next, to: self, isDarkPage: root.preferredStatusBarStyle == .lightContent)
    } else {
      navigationItem.title = nil
      navigationItem.titleView = nil
      if #available(iOS 26.0, *) { navigationItem.subtitle = nil }
      navigationItem.leftBarButtonItems = nil
      navigationItem.rightBarButtonItems = nil
      navigationItem.backButtonTitle = nil
      navigationItem.largeTitleDisplayMode = .automatic
      navigationItem.standardAppearance = nil
      navigationItem.scrollEdgeAppearance = nil
      navigationItem.compactAppearance = nil
    }
    if navigationController?.topViewController === self {
      updateBar(appliedSpec, animated: false)
    }
  }

  private func updateBar(_ spec: BakeHeaderSpec?, animated: Bool) {
    guard let nav = navigationController else { return }
    nav.navigationBar.tintColor = spec?.tintColor ?? originalTint
    nav.navigationBar.prefersLargeTitles = originalLargeTitles || spec?.largeTitle == true
    let hidden = spec?.hidden ?? originalHidden
    if nav.isNavigationBarHidden != hidden { nav.setNavigationBarHidden(hidden, animated: animated) }
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    view.accessibilityElementsHidden = false
    syncHeader()
    updateBar(appliedSpec, animated: animated)
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    view.accessibilityElementsHidden = true
    if let tc = transitionCoordinator {
      tc.animate(alongsideTransition: nil) { [weak self] ctx in
        if ctx.isCancelled { self?.view.accessibilityElementsHidden = false }
      }
    }
    if isMovingFromParent { updateBar(nil, animated: animated) }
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
    layoutTabBar()
  }

  /// A bar in this page sits at its bottom and moves with it. The content ends above the bar.
  func layoutTabBar() {
    guard showsOwnTabBar, let root, !root.fitsContent else { return }
    tabBar = root.activeTabBar(tabBar, in: viewport, page: self)
    var top = CGFloat.infinity
    if let tabBar, !tabBar.isHidden {
      tabBar.isUserInteractionEnabled = true
      tabBar.autoresizingMask = [.flexibleWidth, .flexibleTopMargin]
      root.pin(tabBar, in: view, page: self, safeBottom: view.safeAreaInsets.bottom)
      if !root.ignoresSafeArea { top = tabBar.frame.minY }
    }
    for case let content as BakeScrollView in viewport.subviews {
      BakeNativeRootView.syncBottomInset(of: content, tabBar: max(0, viewport.convert(content.frame, to: view).maxY - top))
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    view.accessibilityElementsHidden = false
    pendingReplaceAnimator = nil
    syncTabBarOwnership()
    if let navigationController { syncBackButtons(in: navigationController) }
    entered?()
    entered = nil
  }

  /// The two-finger Z of VoiceOver.
  override func accessibilityPerformEscape() -> Bool { preventBack() || super.accessibilityPerformEscape() }

  func isPage(of root: BakeNativeRootView) -> Bool { self.root === root }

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
      // The root must not find them while JavaScript has not removed the page yet.
      for tabBar in root?.host.tabBars ?? [] where tabBar.page === self { tabBar.removeFromSuperview() }
      releaseBackButtons()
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
  /// The page that a `pop` of the app waits to remove, while another transition runs.
  private weak var pendingPop: UIViewController?
  private var protectedKeys = Set<String>()
  private var waitingForTransition = false
  private var tabs: BakeTabStacks?
  private var interactivePop: BakeScreenInteractivePop?
  var hostsTabs: Bool { tabs?.isMounted == true }
  private let templates: [String: BakeScreenTemplate]
  private let embedded: Bool
  private var hadTabBars = false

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
    self.embedded = embedded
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
    guard interactivePop == nil else { return }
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
      pendingPop = nil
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
          // The user can be taking this page away at the same moment. Then it goes once, and not the one below too.
          pendingPop = leavingPage(of: nav) ?? nav.topViewController
          scheduleAfterTransition(nav)
          return true
        }
        let animated = !((nav.topViewController as? BakePageController)?.suppressesAnimation ?? false)
        return nav.popViewController(animated: animated) != nil
      }
    case "preventDismiss":
      guard args.count > 1, let key = args[0] as? String, let on = args[1] as? Bool else { return false }
      if on { protectedKeys.insert(key) } else { protectedKeys.remove(key) }
      let pages = nav.viewControllers + [leavingPage(of: nav)].compactMap { $0 }
      guard let root, let page = pages.lazy.compactMap({ $0 as? BakePageController }).first(where: { $0.key == key })
      else { return nil }
      if on { ensureInteractivePop(on: nav, root: root) }
      page.setPreventsDismiss(on, in: nav)
    case "reset":
      protectedKeys = []
      pending = nil
      pendingPop = nil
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
    root?.transitionSource(id: enter.key)?.removeFromSuperview()
  }

  /// The page that a running pop takes away. UIKit has it out of the list from the start of the transition.
  private func leavingPage(of nav: UINavigationController) -> UIViewController? {
    guard let from = nav.transitionCoordinator?.viewController(forKey: .from),
          !nav.viewControllers.contains(from) else { return nil }
    return from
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
      pendingPop = nil
      return
    }
    if nav.transitionCoordinator != nil {
      scheduleAfterTransition(nav)
      return
    }
    if let page = pendingPop {
      pendingPop = nil
      guard nav.topViewController !== owner, nav.topViewController === page else { return }
      let animated = !((nav.topViewController as? BakePageController)?.suppressesAnimation ?? false)
      _ = nav.popViewController(animated: animated)
      return
    }
    mount()
  }

  /// The pages of a tab are in the root, and their bar is the root's.
  func layoutTabBars() {
    let hasTabBars = root?.host.tabBars.isEmpty == false
    guard hasTabBars || hadTabBars else { return }
    hadTabBars = hasTabBars
    for page in owner?.navigationController?.viewControllers ?? [] { (page as? BakePageController)?.layoutTabBar() }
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
    destination.showsOwnTabBar = !embedded
    destination.install(page, from: root, in: nav)
    destination.entered = { [weak root] in
      DispatchQueue.main.async { root?.sendEvent("BakeNativeScreen.entered", payload: enter.key) }
    }
    destination.prevented = { [weak root] in
      DispatchQueue.main.async { root?.sendEvent("BakeNativeScreen.prevented", payload: enter.key) }
    }
    destination.popped = { [weak nav, weak root, weak self] in
      self?.protectedKeys.remove(enter.key)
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
        if nav.delegate === root { ensureInteractivePop(on: nav, root: root) }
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
        outgoing?.popped = { [weak root, weak self] in
          self?.protectedKeys.remove(outgoingKey)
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
    if protectedKeys.contains(enter.key) {
      ensureInteractivePop(on: nav, root: root)
      destination.setPreventsDismiss(true, in: nav)
    }
    destination.syncBackButtons(in: nav)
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
