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
  /// What the look of that bar was last made for.
  private var tabBarInputs: BakePageTabBarInputs?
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
  /// The bar of a page without a `<Header>`: hidden in a stack of ours, as the host gave it in the host's.
  private(set) var barWithoutHeader: BakeBarState?
  /// The bar of the host's page under this one and the pages of ours below it, which can all leave at once.
  private var barBefore: BakeBarState?
  /// The pages under this one when it opened, and whether the root's own screen was one of them.
  private let before = NSHashTable<UIViewController>.weakObjects()
  private var rootWasUnder = false
  /// The host has its bar again. UIKit can still name this page as the top until it is gone.
  private var gaveBarBack = false
  /// The tint of the bar after this page set its own or the host's.
  private var tintLeft: UIColor?
  /// The bar came with the transition that shows this page.
  private var barSlidIn = false
  /// How often this page was laid out once more under its bar. For tests.
  private(set) var barLayouts = 0

  func install(_ page: UIView, from root: BakeNativeRootView, in nav: UINavigationController, barWithoutHeader: BakeBarState) {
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
    barBefore = (nav.topViewController as? BakePageController)?.barBefore ?? BakeBarState(of: nav)
    self.barWithoutHeader = barWithoutHeader
    nav.viewControllers.forEach(before.add)
    rootWasUnder = root.hostViewController().map(nav.viewControllers.contains) == true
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
      over: pageView, spec: next?.spec, on: self, in: next == nil && barWithoutHeader?.hidden == true ? nil : bar
    )
    self.look = look
    let style = look.style
    // iOS 26 blurs the page under the bar into this color, and the title stands on it.
    if look.pageArgb == 0 {
      let hosts = root.hostsBackground ?? .systemBackground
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
    if navigationController?.topViewController === self, !gaveBarBack {
      updateBar(animated: false)
    }
  }

  private var statusStyle: UIStatusBarStyle = .default
  override var preferredStatusBarStyle: UIStatusBarStyle { statusStyle }

  /// The bar of this page.
  private func updateBar(animated: Bool) {
    updateBar(barWithoutHeader, appliedSpec, tint: root?.syncedTint(appliedStyle), animated: animated)
  }

  /// `tint`: the one of a page whose `<Header>` names none.
  private func updateBar(
    _ base: BakeBarState?, _ spec: BakeHeaderSpec?, tint: UIColor? = nil, in nav: UINavigationController? = nil, animated: Bool
  ) {
    guard let nav = nav ?? navigationController, let base else { return }
    BakeHostBar.setTint(spec?.tintColor ?? tint ?? base.tint, on: nav.navigationBar)
    tintLeft = nav.navigationBar.tintColor
    nav.navigationBar.prefersLargeTitles = base.largeTitles || spec?.largeTitle == true
    let hidden = spec?.hidden ?? base.hidden
    if nav.isNavigationBarHidden != hidden {
      nav.setNavigationBarHidden(hidden, animated: animated)
      barSlidIn = animated && !hidden
    }
    syncBackSwipe()
  }

  /// UIKit works out the page's safe area while the bar slides in. In a controller that starts below the window's top it
  /// moves the bar 10 points down after that (iOS 26) and leaves the page as it is, also with controllers of its own.
  /// So a page that is under the bar when all rest is laid out once more.
  private func startWhereTheBarEnds() {
    guard barSlidIn, let nav = navigationController, nav.topViewController === self, nav.transitionCoordinator == nil else { return }
    barSlidIn = false
    guard !nav.isNavigationBarHidden else { return }
    nav.view.layoutIfNeeded()
    let bar = nav.navigationBar
    let page = view.safeAreaInsets.top - additionalSafeAreaInsets.top
    guard view.convert(bar.bounds, from: bar).maxY > page + 0.5 else { return }
    barLayouts += 1
    for each in [bar, nav.view, view] { each?.setNeedsLayout() }
    nav.view.layoutIfNeeded()
  }

  /// Also while a page slides in, because the user can swipe it back then. A swipe that runs keeps its delegate:
  /// `viewDidAppear` and `viewDidDisappear` follow.
  private func syncBackSwipe() {
    guard let nav = navigationController, nav.transitionCoordinator?.initiallyInteractive != true else { return }
    BakeHiddenBarBackSwipe.sync(nav)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    view.accessibilityElementsHidden = false
    gaveBarBack = false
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
    // iOS 27.2 keeps this page in its controller until the end. Older versions are not measured: `stack` is there in case
    // one takes it out before: nobody else gives the bar back then.
    guard let nav = navigationController ?? stack else { return }
    // The transition of a modal over the stack names the modal, which is no page of it.
    let coming = nav.transitionCoordinator?.viewController(forKey: .to).flatMap { $0.navigationController === nav ? $0 : nil }
    let front = coming ?? (nav.topViewController === self ? nil : nav.topViewController)
    let exit = pageExit(from: nav, to: front)
    if exit == .covered, front != nil, !(front is BakePageController) {
      // Over this page or in its place: only the end tells. A page that stays was covered, and the bar is the host's.
      nav.transitionCoordinator?.animate(alongsideTransition: nil) { [self, weak nav, weak front] end in
        guard !end.isCancelled, let nav else { return }
        giveBarBackLate(in: nav, to: front)
      }
    }
    guard exit != .covered else { return }
    if case .toHost(let rootStays) = exit {
      gaveBarBack = true
      // Without the root's screen, the page in front is one the host had before our bar.
      updateBar(rootStays ? barBefore : barWithoutHeader, nil, in: nav, animated: animated)
    }
    root?.paintAroundOwnPageIfSeen()
  }

  /// A new page of the host in the place of this one looks like a push over it, until this one leaves the list. By then
  /// the host has had its turn, so what it changed on the bar stays. A bar that shows stays too: the host may have shown
  /// it itself, and without it the user could have no way back.
  func giveBarBackLate(in nav: UINavigationController, to front: UIViewController?) {
    guard !nav.viewControllers.contains(self), let barWithoutHeader, let barBefore, !(nav.topViewController is BakePageController)
    else { return }
    let host = root?.hostViewController().map(nav.viewControllers.contains) == true ? barBefore : barWithoutHeader
    let bar = nav.navigationBar
    if bar.tintColor == tintLeft { BakeHostBar.setTint(host.tint, on: bar) }
    // Nothing tells who set the other two last. With another page in front by now they stay as they are.
    guard let front, nav.topViewController === front else { return }
    if bar.prefersLargeTitles == (barWithoutHeader.largeTitles || appliedSpec?.largeTitle == true) {
      bar.prefersLargeTitles = host.largeTitles
    }
    if !host.hidden, nav.isNavigationBarHidden, appliedSpec?.hidden ?? barWithoutHeader.hidden {
      nav.setNavigationBarHidden(false, animated: false)
    }
  }

  private func pageExit(from nav: UINavigationController, to front: UIViewController?) -> BakePageExit {
    .of(
      self, in: nav.viewControllers, front: front, frontIsOurs: front is BakePageController, before: before.allObjects,
      root: root?.hostViewController(), rootWasUnder: rootWasUnder, isMovingFromParent: isMovingFromParent
    )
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
    // The host can hide or show the bar itself, and only the insets tell.
    syncBackSwipe()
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
      let inputs = BakePageTabBarInputs(look: root.lookInputs, bar: BakeSameObject(tabBar), color: tabBar.barColor)
      if inputs != tabBarInputs {
        tabBarInputs = inputs
        tabBar.follow(pageIsDark: root.pageIsDark(pageView, bar: tabBar.barColor))
      }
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
    if let navigationController {
      syncBackButtons(in: navigationController)
      BakeHiddenBarBackSwipe.sync(navigationController)
    }
    // After the transition, which can still run here.
    if barSlidIn { DispatchQueue.main.async { [weak self] in self?.startWhereTheBarEnds() } }
    entered?()
    entered = nil
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if let nav = navigationController ?? stack { BakeHiddenBarBackSwipe.sync(nav) }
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
      // A page that goes while a modal of the host covers it hears nothing else.
      if let stack { BakeHiddenBarBackSwipe.sync(stack) }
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
  /// The pushed page the user sees; nil while that is the root's own.
  var frontPage: BakePageController? {
    (tabs?.activeNavigation ?? owner?.navigationController)?.topViewController as? BakePageController
  }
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
    guard let page = root?.transitionSource(id: enter.key) else { return }
    root?.setOnOwnScreen(page)
    page.removeFromSuperview()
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
    // The bar may show the `<Header>` of the page below right now, so its present state comes last.
    let below = nav.viewControllers.lazy.compactMap { ($0 as? BakePageController)?.barWithoutHeader }.first
    var bare = below ?? root.savedNavBar.map(BakeBarState.init) ?? BakeBarState(of: nav)
    // One that stands there is the tint of the root's page.
    bare.tint = nil
    destination.install(page, from: root, in: nav, barWithoutHeader: bare)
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
