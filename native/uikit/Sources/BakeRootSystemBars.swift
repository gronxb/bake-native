#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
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
  /// `preferredStatusBarStyle`, and for a full-screen `BakeNativeRootView` (`isScreenOf(vc)`) whose
  /// page needs other colors than the system's bar (`BakeBarStyle`) sets the screen's own
  /// `overrideUserInterfaceStyle`, transparent `scrollEdgeAppearance`, and translucent
  /// `standardAppearance` / `compactAppearance` (never an opaque flat bar color). Only mutates `nav.navigationBar.tintColor` and
  /// `vc.view.backgroundColor` when `syncsHostSystemChrome` is explicitly opted in.
  func syncSystemBarsToPageBackground() {
    guard !fitsContent, let doc else { return }
    let rootBgArgb = bake_native_doc_root_bg_argb(doc)
    let hasOpaqueRootBg = ((rootBgArgb >> 24) & 0xFF) > 128

    // Without a background the root keeps its canvas; the bars still follow the page.
    let bg: UIColor?
    if hasOpaqueRootBg {
      if lastSystemBarBgArgb == rootBgArgb, let cached = lastSystemBarBg {
        bg = cached
      } else {
        bg = bakeColor(rootBgArgb)
      }
    } else if let detected = detectOpaquePageBackground(in: pageContentView) {
      bg = detected
    } else {
      bg = nil
    }

    if let bg {
      if backgroundColor != bg { backgroundColor = bg }
      if pageScrollView.backgroundColor != bg { pageScrollView.backgroundColor = bg }
    }

    syncSharedBarsToFrontPage()
    let style = barStyle()

    let prevBg = lastSystemBarBg
    lastSystemBarBgArgb = hasOpaqueRootBg ? rootBgArgb : 0
    lastSystemBarBg = bg

    guard !chromeSyncSuspended, let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    // The page's own screen: its navigation bar follows the page through the screen's own
    // `overrideUserInterfaceStyle` and navigation item. The host's view, the shared bar's tint and
    // other screens stay the host's unless it opts in (`syncsHostSystemChrome`).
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
      && lastSystemBarStyle == style
      && lastSystemBarExternalHeader == isHostingExternalHeader
      && lastSystemBarNavVisible == navBarVisible
    {
      return
    }
    lastSystemBarStyle = style
    lastSystemBarExternalHeader = isHostingExternalHeader
    lastSystemBarNavVisible = navBarVisible
    systemBarSyncedWithVC = true

    if style == .system && !syncsHost {
      if savedSystemChrome != nil {
        restoreSavedSystemChrome()
      }
      vc.setNeedsStatusBarAppearanceUpdate()
      return
    }

    if savedSystemChrome == nil {
      // What a hosted `<Header>` set is ours; the host gets its item back empty (restoreHeaderChrome).
      let hostItem = isHostingExternalHeader ? nil : vc.navigationItem
      savedSystemChrome = SavedSystemChrome(
        viewController: vc,
        navBarTintColor: nav?.navigationBar.tintColor,
        hasSavedNavBarTint: nav != nil,
        didMutateNavBarTint: false,
        vcBackgroundColor: vc.view.backgroundColor,
        didMutateVcBackgroundColor: false,
        overrideUserInterfaceStyle: vc.overrideUserInterfaceStyle,
        didMutateOverrideUserInterfaceStyle: false,
        standardAppearance: hostItem?.standardAppearance,
        scrollEdgeAppearance: hostItem?.scrollEdgeAppearance,
        compactAppearance: hostItem?.compactAppearance
      )
    } else if savedSystemChrome?.hasSavedNavBarTint == false, let nav {
      savedSystemChrome?.navBarTintColor = nav.navigationBar.tintColor
      savedSystemChrome?.hasSavedNavBarTint = true
    }

    if style != .system {
      if vc.overrideUserInterfaceStyle != style.userInterfaceStyle {
        savedSystemChrome?.didMutateOverrideUserInterfaceStyle = true
        vc.overrideUserInterfaceStyle = style.userInterfaceStyle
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
      let hostKeepsItsBar = style == .light
        && nav.flatMap { nav in savedSystemChrome.map { Self.hostStyled(nav.navigationBar, item: $0) } } == true
      if style != .system && navBarVisible && !hostKeepsItsBar {
        let standard = style.standardAppearance()
        vc.navigationItem.standardAppearance = standard
        vc.navigationItem.compactAppearance = standard
        vc.navigationItem.scrollEdgeAppearance = style.scrollEdgeAppearance()
        if syncsHost, style == .dark, savedSystemChrome?.hasSavedNavBarTint == true {
          savedSystemChrome?.didMutateNavBarTint = true
          nav?.navigationBar.tintColor = .white
        }
      }
      if style != .dark, let saved = savedSystemChrome {
        if style == .system || hostKeepsItsBar {
          vc.navigationItem.standardAppearance = saved.standardAppearance
          vc.navigationItem.scrollEdgeAppearance = saved.scrollEdgeAppearance
          vc.navigationItem.compactAppearance = saved.compactAppearance
        }
        if saved.didMutateNavBarTint {
          nav?.navigationBar.tintColor = saved.navBarTintColor
          savedSystemChrome?.didMutateNavBarTint = false
        }
      }
    }

    if syncsHost, let bg, vc.view.backgroundColor != bg {
      savedSystemChrome?.didMutateVcBackgroundColor = true
      vc.view.backgroundColor = bg
    }
    vc.setNeedsStatusBarAppearanceUpdate()
  }
}
#endif
