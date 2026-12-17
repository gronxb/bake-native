#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeNativeRootView {
  // MARK: - Chrome Restoration

  func restoreSavedSystemChrome() {
    unregisterWindowTraitObserver()
    guard let saved = savedSystemChrome else { return }
    savedSystemChrome = nil
    guard let vc = saved.viewController ?? hostViewController() else { return }
    if saved.didMutateVcBackgroundColor {
      vc.view.backgroundColor = saved.vcBackgroundColor
    }
    if saved.didMutateOverrideUserInterfaceStyle,
       vc.overrideUserInterfaceStyle != saved.overrideUserInterfaceStyle
    {
      vc.overrideUserInterfaceStyle = saved.overrideUserInterfaceStyle
    }
    if !isHostingExternalHeader {
      vc.navigationItem.standardAppearance = saved.standardAppearance
      vc.navigationItem.scrollEdgeAppearance = saved.scrollEdgeAppearance
      vc.navigationItem.compactAppearance = saved.compactAppearance
    }
    if saved.didMutateNavBarTint, let nav = vc.navigationController {
      nav.navigationBar.tintColor = saved.navBarTintColor
    }
    if !isHostingExternalHeader, vc.contentScrollView(for: .top) === pageScrollView {
      vc.setContentScrollView(nil, for: .top)
    }
    vc.setNeedsStatusBarAppearanceUpdate()
  }

  private func restoreHeaderChrome(animated: Bool) {
    guard let saved = savedNavBar else { return }
    savedNavBar = nil
    lastAppliedHeaderSpec = nil
    lastAppliedHeaderDarkPage = false
    let wasHostingHeader = isHostingExternalHeader
    isHostingExternalHeader = false
    if wasHostingHeader {
      setNeedsLayout()
    }
    guard let vc = hostViewController() else { return }
    let item = vc.navigationItem
    item.title = saved.title
    item.titleView = nil
    if #available(iOS 26.0, *) {
      item.subtitle = nil
    }
    item.largeTitleDisplayMode = saved.largeDisplayMode
    item.leftBarButtonItems = nil
    item.rightBarButtonItems = nil
    item.standardAppearance = nil
    item.scrollEdgeAppearance = nil
    item.compactAppearance = nil
    if let nav = vc.navigationController {
      nav.navigationBar.tintColor = saved.tintColor
      nav.navigationBar.prefersLargeTitles = saved.prefersLargeTitles
      if nav.isNavigationBarHidden != saved.hidden {
        nav.setNavigationBarHidden(saved.hidden, animated: animated)
      }
    }
  }

  public func restoreNavigationChrome(animated: Bool = false) {
    chromeSyncSuspended = true
    invalidateSystemBarCache()
    if animated, let vc = hostViewController(), let tc = vc.transitionCoordinator {
      // Restore shared UINavigationBar properties immediately while keeping per-VC
      // overrideUserInterfaceStyle and navigationItem appearances intact during the transition so
      // interactive swipe-back cross-fades cleanly without a seam or title flash.
      if let saved = savedSystemChrome, saved.didMutateNavBarTint, let nav = vc.navigationController {
        nav.navigationBar.tintColor = saved.navBarTintColor
        savedSystemChrome?.didMutateNavBarTint = false
      }
      if let saved = savedNavBar, let nav = vc.navigationController {
        nav.navigationBar.tintColor = saved.tintColor
        nav.navigationBar.prefersLargeTitles = saved.prefersLargeTitles
        if nav.isNavigationBarHidden != saved.hidden {
          nav.setNavigationBarHidden(saved.hidden, animated: animated)
        }
      }
      tc.animate(alongsideTransition: nil) { [weak self] context in
        guard let self else { return }
        if context.isCancelled {
          self.chromeSyncSuspended = false
          self.invalidateSystemBarCache()
          self.schedulePostCommitChromeSync()
        } else {
          self.restoreHeaderChrome(animated: false)
          self.restoreSavedSystemChrome()
        }
      }
      return
    }
    restoreHeaderChrome(animated: animated)
    restoreSavedSystemChrome()
  }

  // MARK: - Header Chrome Sync

  func findHeaderView(in container: UIView, depth: Int = 0) -> BakeHeaderView? {
    if depth > 4 { return nil }
    for sub in container.subviews {
      if let header = sub as? BakeHeaderView {
        return header
      }
      if let nested = findHeaderView(in: sub, depth: depth + 1) {
        return nested
      }
    }
    return nil
  }

  private static func blurStyle(_ raw: String?) -> UIBlurEffect.Style? {
    guard let raw, !raw.isEmpty, raw != "none" else { return nil }
    switch raw.lowercased() {
    case "regular": return .regular
    case "prominent": return .prominent
    case "light", "systemmaterial", "systemmateriallight": return .systemMaterialLight
    case "dark", "systemmaterialdark": return .systemMaterialDark
    case "ultrathin", "systemultrathinmaterial": return .systemUltraThinMaterial
    case "thin", "systemthinmaterial": return .systemThinMaterial
    case "thick", "systemthickmaterial": return .systemThickMaterial
    case "chrome", "systemchromematerial": return .systemChromeMaterial
    default: return .systemChromeMaterial
    }
  }

  private func makeBarItem(_ it: BakeHeaderItem, header: BakeHeaderView, spec: BakeHeaderSpec) -> UIBarButtonItem {
    let action = UIAction { [weak self, weak header] _ in
      guard let self, let header else { return }
      self.host.dispatchHeaderItemPress(for: header, itemId: it.id)
    }
    let itemTint = it.tintColor ?? spec.tintColor
    if #available(iOS 26.0, *) {
      let b: UIBarButtonItem
      if let s = it.systemImage, let img = UIImage(systemName: s) {
        b = UIBarButtonItem(image: img, primaryAction: action)
        b.accessibilityLabel = it.title ?? it.id
      } else {
        b = UIBarButtonItem(title: it.title ?? it.id, primaryAction: action)
      }
      b.isEnabled = !it.disabled
      b.tintColor = itemTint
      if let badge = it.badge {
        b.badge = Int(badge).map { .count($0) } ?? .string(badge)
      }
      return b
    }

    if let badge = it.badge {
      let btn = UIButton(type: .system)
      btn.tintColor = itemTint ?? .tintColor
      btn.isEnabled = !it.disabled
      if let s = it.systemImage, let img = UIImage(systemName: s) {
        btn.setImage(img, for: .normal)
        btn.accessibilityLabel = it.title ?? it.id
      } else {
        btn.setTitle(it.title ?? it.id, for: .normal)
      }
      btn.sizeToFit()
      btn.frame.size.width = max(32, btn.frame.width + 6)
      btn.frame.size.height = max(32, btn.frame.height)
      btn.addAction(action, for: .touchUpInside)

      let pill = UILabel()
      pill.text = badge
      pill.font = UIFont.systemFont(ofSize: 10, weight: .bold)
      pill.textColor = .white
      pill.backgroundColor = .systemRed
      pill.textAlignment = .center
      pill.layer.cornerRadius = 8
      pill.clipsToBounds = true
      let w = max(16, pill.intrinsicContentSize.width + 8)
      pill.frame = CGRect(x: btn.bounds.width - w * 0.55, y: -2, width: w, height: 16)
      btn.addSubview(pill)
      let barBtn = UIBarButtonItem(customView: btn)
      barBtn.isEnabled = !it.disabled
      barBtn.accessibilityLabel = it.title ?? it.id
      return barBtn
    }

    let b: UIBarButtonItem
    if let s = it.systemImage, let img = UIImage(systemName: s) {
      b = UIBarButtonItem(image: img, primaryAction: action)
      b.accessibilityLabel = it.title ?? it.id
    } else {
      b = UIBarButtonItem(title: it.title ?? it.id, primaryAction: action)
    }
    b.isEnabled = !it.disabled
    b.tintColor = itemTint
    return b
  }

  private func syncHeaderChromeIfNeeded() {
    if host.headerViewCount == 0 && !isHostingExternalHeader && observedHeaderView == nil {
      return
    }
    syncHeaderChrome()
  }

  func syncHeaderChromeForTesting() {
    syncHeaderChrome()
  }

  private func syncHeaderChrome() {
    if screenStack?.hostsTabs == true { return }
    guard !fitsContent, !isContainerMounted, !chromeSyncSuspended else { return }
    guard let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    let headerView = findHeaderView(in: pageContentView)
    if headerView !== observedHeaderView {
      lastAppliedHeaderSpec = nil
      observedHeaderView = headerView
      headerView?.onSpecChanged = { [weak self] in
        self?.schedulePostCommitChromeSync()
      }
    }

    guard let headerView, let spec = headerView.spec else {
      if isHostingExternalHeader {
        invalidateSystemBarCache()
        restoreHeaderChrome(animated: false)
        pageScrollView.contentInsetAdjustmentBehavior = .never
        syncPageScrollBottomInset()
        onNeedsFullScreenTopLayout?(false)
        syncSystemBarsToPageBackground()
      }
      return
    }

    guard let nav = vc.navigationController else {
      headerView.hostedExternally = false
      return
    }
    guard nav.topViewController === vc else { return }

    let wasHostingHeader = isHostingExternalHeader
    headerView.hostedExternally = true
    isHostingExternalHeader = true
    if !wasHostingHeader {
      setNeedsLayout()
    }

    if savedNavBar == nil {
      savedNavBar = SavedNavBarState(
        title: vc.navigationItem.title,
        largeDisplayMode: vc.navigationItem.largeTitleDisplayMode,
        tintColor: nav.navigationBar.tintColor,
        prefersLargeTitles: nav.navigationBar.prefersLargeTitles,
        hidden: nav.isNavigationBarHidden
      )
    }

    onNeedsFullScreenTopLayout?(true)
    if usesPageScrollView {
      // Only a bar the page runs under insets it; a hidden or transparent bar, or a screen
      // drawn edge to edge (env(safe-area-inset-*)), leaves the page its own insets.
      let underBar = !spec.transparent && !spec.hidden && !ignoresSafeArea
      let wantAdjustment: UIScrollView.ContentInsetAdjustmentBehavior = underBar ? .always : .never
      if pageScrollView.contentInsetAdjustmentBehavior != wantAdjustment {
        pageScrollView.contentInsetAdjustmentBehavior = wantAdjustment
        syncPageScrollBottomInset()
      }
      vc.setContentScrollView(pageScrollView, for: .top)
    }

    // A header without an explicit background color follows a dark page with transparent
    // scrollEdge + default translucent standard/compact material (never an opaque flat color).
    let isDarkPage = preferredStatusBarStyle == .lightContent
    if lastAppliedHeaderSpec != spec || lastAppliedHeaderDarkPage != isDarkPage {
      lastAppliedHeaderSpec = spec
      lastAppliedHeaderDarkPage = isDarkPage
      if spec.largeTitle { nav.navigationBar.prefersLargeTitles = true }
      applyHeader(spec, from: headerView, to: vc, isDarkPage: isDarkPage)
    }

    nav.navigationBar.tintColor = spec.tintColor ?? savedNavBar?.tintColor
    if nav.isNavigationBarHidden != spec.hidden {
      nav.setNavigationBarHidden(spec.hidden, animated: false)
    }
  }

  func applyHeader(_ spec: BakeHeaderSpec, from headerView: BakeHeaderView, to vc: UIViewController, isDarkPage: Bool) {
    let item = vc.navigationItem
    item.title = spec.title
    if #available(iOS 26.0, *) {
      let subtitle = spec.subtitle
      if item.subtitle != subtitle {
        if let tc = vc.transitionCoordinator {
          tc.animate(alongsideTransition: nil) { [weak vc] _ in
            vc?.navigationItem.subtitle = subtitle
          }
        } else {
          item.subtitle = subtitle
        }
      }
      item.titleView = nil
    } else if !spec.largeTitle, let sub = spec.subtitle, !sub.isEmpty {
      let stack = UIStackView()
      stack.axis = .vertical
      stack.alignment = .center
      stack.spacing = 0
      let tLbl = UILabel()
      tLbl.text = spec.title
      tLbl.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
      tLbl.textColor = spec.titleColor ?? .label
      let sLbl = UILabel()
      sLbl.text = sub
      sLbl.font = UIFont.systemFont(ofSize: 12, weight: .regular)
      sLbl.textColor = spec.titleColor?.withAlphaComponent(0.75) ?? .secondaryLabel
      stack.addArrangedSubview(tLbl)
      stack.addArrangedSubview(sLbl)
      item.titleView = stack
    } else {
      item.titleView = nil
    }

    item.largeTitleDisplayMode = spec.largeTitle ? .always : .never
    item.backButtonTitle = spec.backTitle
    item.leftItemsSupplementBackButton = true
    item.leftBarButtonItems = spec.leftItems.map { makeBarItem($0, header: headerView, spec: spec) }
    item.rightBarButtonItems = spec.rightItems.reversed().map { makeBarItem($0, header: headerView, spec: spec) }

    let hasCustomAppearance = spec.transparent
      || spec.backgroundColor != nil
      || spec.blurEffect != nil
      || !spec.shadowVisible
      || spec.titleColor != nil
    if hasCustomAppearance {
      let a = UINavigationBarAppearance()
      if spec.transparent {
        a.configureWithTransparentBackground()
      } else if let bg = spec.backgroundColor {
        a.configureWithOpaqueBackground()
        a.backgroundColor = bg
      } else {
        a.configureWithDefaultBackground()
        if let style = Self.blurStyle(spec.blurEffect) {
          a.backgroundEffect = UIBlurEffect(style: style)
        }
      }
      if !spec.shadowVisible || spec.transparent {
        a.shadowColor = .clear
      }
      if isDarkPage && spec.backgroundColor == nil {
        Self.configureDarkPageBarTextAndButtons(on: a)
      }
      if let titleColor = spec.titleColor {
        a.titleTextAttributes[.foregroundColor] = titleColor
        a.largeTitleTextAttributes[.foregroundColor] = titleColor
      }
      item.standardAppearance = a
      item.compactAppearance = a
      if spec.transparent || spec.backgroundColor != nil {
        item.scrollEdgeAppearance = a
      } else {
        let edge = UINavigationBarAppearance()
        edge.configureWithTransparentBackground()
        if !spec.shadowVisible || isDarkPage {
          edge.shadowColor = .clear
        }
        if isDarkPage {
          Self.configureDarkPageBarTextAndButtons(on: edge)
        }
        edge.titleTextAttributes = a.titleTextAttributes
        edge.largeTitleTextAttributes = a.largeTitleTextAttributes
        item.scrollEdgeAppearance = edge
      }
    } else if isDarkPage {
      let standard = Self.darkPageStandardBarAppearance()
      let scrollEdge = Self.darkPageScrollEdgeBarAppearance()
      item.standardAppearance = standard
      item.compactAppearance = standard
      item.scrollEdgeAppearance = scrollEdge
    } else {
      item.standardAppearance = nil
      item.compactAppearance = nil
      item.scrollEdgeAppearance = nil
    }
  }

  // MARK: - System Bars & Post-Commit Chrome Sync

  private func detectOpaquePageBackground(in container: UIView, depth: Int = 0) -> UIColor? {
    if depth > 3 { return nil }
    let safeFrame = effectiveSafeFrame()
    let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
    let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
    guard vpW > 1 && vpH > 1 else { return nil }
    for child in container.subviews {
      if child.isHidden || child.alpha <= 0.01 { continue }
      // Only consider full-viewport wrappers starting near the top; ignore below-the-fold spacers, cards, or headers.
      let inScroll = container.convert(child.frame, to: pageContentView)
      guard BakeRootLayoutLogic.isOpaquePageBackgroundCandidate(
        frameInPage: inScroll,
        viewportWidth: vpW,
        viewportHeight: vpH
      ) else { continue }
      if let bg = child.backgroundColor, bg != .clear {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        if bg.getRed(&r, green: &g, blue: &b, alpha: &a), a > 0.5 {
          return bg
        }
      }
      if let nested = detectOpaquePageBackground(in: child, depth: depth + 1) {
        return nested
      }
    }
    return nil
  }

  /// Transparent scroll-edge appearance for a dark page: at scroll top no opaque bar is drawn,
  /// so the page's own background (including frame 0 from `.baked`) shines seamlessly edge-to-edge
  /// under the bar and interactive swipe-back slides with zero seam.
  static func darkPageScrollEdgeBarAppearance() -> UINavigationBarAppearance {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithTransparentBackground()
    appearance.shadowColor = .clear
    configureDarkPageBarTextAndButtons(on: appearance)
    return appearance
  }

  /// Default translucent material appearance for a dark page when scrolled: UIKit's native blur /
  /// iOS 26 Liquid Glass darkened by `vc.overrideUserInterfaceStyle = .dark`, never a flat opaque
  /// rectangle.
  static func darkPageStandardBarAppearance() -> UINavigationBarAppearance {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithDefaultBackground()
    configureDarkPageBarTextAndButtons(on: appearance)
    return appearance
  }

  private static func configureDarkPageBarTextAndButtons(on appearance: UINavigationBarAppearance) {
    appearance.titleTextAttributes = [.foregroundColor: UIColor.white]
    appearance.largeTitleTextAttributes = [.foregroundColor: UIColor.white]
    let btnAppearance = UIBarButtonItemAppearance()
    btnAppearance.normal.titleTextAttributes = [.foregroundColor: UIColor.white]
    appearance.buttonAppearance = btnAppearance
    appearance.backButtonAppearance = btnAppearance
    appearance.doneButtonAppearance = btnAppearance
    // The back chevron takes the shared bar's tint; this screen's own is light, and the bar's
    // tint stays the host's.
    if let chevron = UIImage(systemName: "chevron.backward")?.withTintColor(.white, renderingMode: .alwaysOriginal) {
      appearance.setBackIndicatorImage(chevron, transitionMaskImage: chevron)
    }
  }

  /// Whether this root is `vc`'s screen: the whole width of its view down to the bottom, from
  /// the top or the top of its safe area (under a navigation bar).
  private func isScreenOf(_ vc: UIViewController) -> Bool {
    guard let vcView = vc.viewIfLoaded, isDescendant(of: vcView) else {
      return false
    }
    let f = convert(bounds, to: vcView)
    return BakeRootLayoutLogic.isScreenOf(
      frameInVC: f,
      vcBoundsSize: vcView.bounds.size,
      vcSafeAreaTop: vcView.safeAreaInsets.top,
      fitsContent: fitsContent
    )
  }

  func hostViewController() -> UIViewController? {
    nearestViewController()
  }

  func nearestViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let r = responder {
      if let vc = r as? UIViewController { return vc }
      responder = r.next
    }
    return nil
  }

  /// Mirrors a full-viewport page background color onto `self` and `pageScrollView`, updates
  /// `preferredStatusBarStyle`, and for a full-screen `BakeNativeRootView` (`isScreenOf(vc)`) on a
  /// dark page configures per-VC `overrideUserInterfaceStyle = .dark`, transparent
  /// `scrollEdgeAppearance`, and default translucent `standardAppearance` / `compactAppearance`
  /// (never an opaque flat bar color). Only mutates `nav.navigationBar.tintColor` and
  /// `vc.view.backgroundColor` when `syncsHostSystemChrome` is explicitly opted in.
  func syncSystemBarsToPageBackground() {
    guard !fitsContent, let doc else { return }
    let rootBgArgb = bake_doc_root_bg_argb(doc)
    let hasOpaqueRootBg = ((rootBgArgb >> 24) & 0xFF) > 128

    let bg: UIColor
    if hasOpaqueRootBg {
      if lastSystemBarBgArgb == rootBgArgb, let cached = lastSystemBarBg {
        bg = cached
      } else {
        bg = bakeColor(rootBgArgb)
      }
    } else if let detected = detectOpaquePageBackground(in: pageContentView) {
      bg = detected
    } else {
      return
    }

    if backgroundColor != bg {
      backgroundColor = bg
    }
    if pageScrollView.backgroundColor != bg {
      pageScrollView.backgroundColor = bg
    }

    var r: CGFloat = 1, g: CGFloat = 1, b: CGFloat = 1, a: CGFloat = 1
    guard bg.getRed(&r, green: &g, blue: &b, alpha: &a) else { return }
    let isDark = BakeRootLayoutLogic.isDarkPageColor(red: r, green: g, blue: b)
    let nextStatusBarStyle: UIStatusBarStyle = isDark ? .lightContent : .darkContent
    if preferredStatusBarStyle != nextStatusBarStyle {
      preferredStatusBarStyle = nextStatusBarStyle
      onPreferredChromeStyleChanged?()
    }

    let prevBg = lastSystemBarBg
    lastSystemBarBgArgb = hasOpaqueRootBg ? rootBgArgb : 0
    lastSystemBarBg = bg

    guard !chromeSyncSuspended, let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    // The page's own screen: its navigation bar follows a dark page via per-VC
    // `overrideUserInterfaceStyle = .dark`, transparent `scrollEdgeAppearance`, and default
    // translucent `standardAppearance` / `compactAppearance`. The host's view, the shared bar's
    // tint and other screens stay the host's unless it opts in (`syncsHostSystemChrome`).
    let syncsHost = syncsHostSystemChrome
    guard syncsHost || (!isContainerMounted && isScreenOf(vc)) else {
      if savedSystemChrome != nil {
        invalidateSystemBarCache()
        restoreSavedSystemChrome()
      }
      return
    }
    let nav = vc.navigationController
    if let nav, nav.topViewController !== vc { return }

    let navBarVisible = (nav != nil && !(nav?.isNavigationBarHidden ?? true))
    if systemBarSyncedWithVC
      && prevBg == bg
      && lastSystemBarIsDark == isDark
      && lastSystemBarExternalHeader == isHostingExternalHeader
      && lastSystemBarNavVisible == navBarVisible
    {
      return
    }
    lastSystemBarIsDark = isDark
    lastSystemBarExternalHeader = isHostingExternalHeader
    lastSystemBarNavVisible = navBarVisible
    systemBarSyncedWithVC = true

    if !isDark && !syncsHost {
      if savedSystemChrome != nil {
        restoreSavedSystemChrome()
      }
      vc.setNeedsStatusBarAppearanceUpdate()
      return
    }

    if savedSystemChrome == nil {
      savedSystemChrome = SavedSystemChrome(
        viewController: vc,
        navBarTintColor: nav?.navigationBar.tintColor,
        hasSavedNavBarTint: nav != nil,
        didMutateNavBarTint: false,
        vcBackgroundColor: vc.view.backgroundColor,
        didMutateVcBackgroundColor: false,
        overrideUserInterfaceStyle: vc.overrideUserInterfaceStyle,
        didMutateOverrideUserInterfaceStyle: false,
        standardAppearance: vc.navigationItem.standardAppearance,
        scrollEdgeAppearance: vc.navigationItem.scrollEdgeAppearance,
        compactAppearance: vc.navigationItem.compactAppearance
      )
    } else if savedSystemChrome?.hasSavedNavBarTint == false, let nav {
      savedSystemChrome?.navBarTintColor = nav.navigationBar.tintColor
      savedSystemChrome?.hasSavedNavBarTint = true
    }

    if isDark {
      if vc.overrideUserInterfaceStyle != .dark {
        savedSystemChrome?.didMutateOverrideUserInterfaceStyle = true
        vc.overrideUserInterfaceStyle = .dark
      }
      registerWindowTraitObserverIfNeeded()
      if usesPageScrollView, !isHostingExternalHeader, isScreenOf(vc) {
        vc.setContentScrollView(pageScrollView, for: .top)
      }
    } else if let saved = savedSystemChrome {
      unregisterWindowTraitObserver()
      if saved.didMutateOverrideUserInterfaceStyle,
         vc.overrideUserInterfaceStyle != saved.overrideUserInterfaceStyle
      {
        vc.overrideUserInterfaceStyle = saved.overrideUserInterfaceStyle
        savedSystemChrome?.didMutateOverrideUserInterfaceStyle = false
      }
    }

    if !isHostingExternalHeader {
      if isDark && navBarVisible {
        let standard = Self.darkPageStandardBarAppearance()
        let scrollEdge = Self.darkPageScrollEdgeBarAppearance()
        vc.navigationItem.standardAppearance = standard
        vc.navigationItem.compactAppearance = standard
        vc.navigationItem.scrollEdgeAppearance = scrollEdge
        if syncsHost, savedSystemChrome?.hasSavedNavBarTint == true {
          savedSystemChrome?.didMutateNavBarTint = true
          nav?.navigationBar.tintColor = .white
        }
      } else if !isDark, let saved = savedSystemChrome {
        vc.navigationItem.standardAppearance = saved.standardAppearance
        vc.navigationItem.scrollEdgeAppearance = saved.scrollEdgeAppearance
        vc.navigationItem.compactAppearance = saved.compactAppearance
        if saved.didMutateNavBarTint {
          nav?.navigationBar.tintColor = saved.navBarTintColor
          savedSystemChrome?.didMutateNavBarTint = false
        }
      }
    }

    if syncsHost, vc.view.backgroundColor != bg {
      savedSystemChrome?.didMutateVcBackgroundColor = true
      vc.view.backgroundColor = bg
    }
    vc.setNeedsStatusBarAppearanceUpdate()
  }

  func syncPostCommitChrome() {
    host.syncCssExtras(doc: doc)
    if (pageContentView.superview === pageScrollView) != usesPageScrollView {
      syncPageContainerHierarchy()
    }
    screenStack?.mount()
    updateContentHeightIfNeeded()
    layoutPinnedTabBarIfNeeded()
    syncOverlayBackdrop()
    syncSystemBarsToPageBackground()
    syncHeaderChromeIfNeeded()
    host.refreshBackdropBlurs(in: self)
    updateMotionLink()
  }

  func invalidateSystemBarCache() {
    lastSystemBarBgArgb = 0
    lastSystemBarBg = nil
    lastSystemBarIsDark = nil
    systemBarSyncedWithVC = false
  }

  func schedulePostCommitChromeSync() {
    guard !chromeSyncScheduled else { return }
    chromeSyncScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.chromeSyncScheduled = false
      self.syncPostCommitChrome()
    }
  }
}
#endif
