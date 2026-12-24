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
      if !sub.isHidden, let nested = findHeaderView(in: sub, depth: depth + 1) {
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

  func syncHeaderChrome() {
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
        setNeedsLayout()
        commitViewportIfNeeded()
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
        setNeedsLayout()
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
      setNeedsLayout()
    }
    if usesPageScrollView {
      commitViewportIfNeeded()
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

  func syncPostCommitChrome() {
    // A view of the app can close the root while the core commits: nothing goes back on the screen then.
    guard doc != nil else { return }
    NSLog("FRAME-PROBE sync now=%.1f", CACurrentMediaTime() * 1000.0)
    host.applyEffects(doc: doc)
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
    reportLayoutChange()
  }

  /// Tells JS that a commit of the host changed a box it observes. Every such commit ends in
  /// `syncPostCommitChrome`; a listener's own commit schedules the next one.
  ///
  /// While a call further out uses the document, JavaScript may be in the middle of an update. The
  /// report then goes out when that call ends.
  private func reportLayoutChange() {
    guard let doc else { return }
    guard doc.uses == 0 else {
      NSLog("FRAME-PROBE report waits, uses=%d", Int(doc.uses))
      doc.whenUnused = { [weak self] in self?.reportLayoutChange() }
      return
    }
    guard let rt = runtime else { return }
    let taken = doc.use { core in bake_native_doc_take_layout_report(core) }
    NSLog("FRAME-PROBE take_layout_report=%d", Int(taken))
    guard taken != 0 else { return }
    "layout".withCString { tPtr in
      _ = rt.use { js in bake_jsi_dispatch_event(js, nil, tPtr, 0, nil) }
    }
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
