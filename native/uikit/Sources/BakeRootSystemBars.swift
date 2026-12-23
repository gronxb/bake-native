#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  // MARK: - System Bars & Post-Commit Chrome Sync

  /// Whether this root is `vc`'s screen: the whole width of its view down to the bottom, from
  /// the top or the top of its safe area (under a navigation bar).
  func isScreenOf(_ vc: UIViewController) -> Bool {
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

  /// Native parts in a dark page (menus, selections, scroll indicators) are dark because this view
  /// is, never because the host's controller is: its other views and its bar are not ours.
  func setDarkTraits(_ isDark: Bool) {
    setScrollViewTraits(pageIsDark: isDark)
    if isDark {
      guard styleBeforeDarkPage == nil else { return }
      styleBeforeDarkPage = overrideUserInterfaceStyle
      overrideUserInterfaceStyle = .dark
    } else if let hosts = styleBeforeDarkPage {
      styleBeforeDarkPage = nil
      // Another one is a style the host gave this view since.
      if overrideUserInterfaceStyle == .dark { overrideUserInterfaceStyle = hosts }
    }
  }

  /// UIKit gives everything in a navigation bar the traits of the screen's content scroll view. The
  /// host's bar keeps the host's mode, so this one does too, and only the page in it is dark.
  private func setScrollViewTraits(pageIsDark: Bool) {
    let around = pageIsDark ? environmentUserInterfaceStyle() : .unspecified
    if pageScrollView.overrideUserInterfaceStyle != around { pageScrollView.overrideUserInterfaceStyle = around }
    let page: UIUserInterfaceStyle = pageIsDark ? .dark : .unspecified
    if pageContentView.overrideUserInterfaceStyle != page { pageContentView.overrideUserInterfaceStyle = page }
    let indicators: UIScrollView.IndicatorStyle = pageIsDark ? .white : .default
    if pageScrollView.indicatorStyle != indicators { pageScrollView.indicatorStyle = indicators }
  }

  /// Paints the page's background (`pageArgb`) on `self` and `pageScrollView`, updates
  /// `preferredStatusBarStyle`, and for a full-screen `BakeNativeRootView` (`isScreenOf(vc)`) whose
  /// page needs other colors than the system's bar (`BakeBarStyle`) sets the screen's own
  /// transparent `scrollEdgeAppearance` and translucent `standardAppearance` / `compactAppearance`
  /// (never an opaque flat bar color), and on a dark page makes `self` dark (`setDarkTraits`).
  /// Only mutates `nav.navigationBar.tintColor` and `vc.view.backgroundColor` when `syncsHostSystemChrome` is explicitly opted in.
  func syncSystemBarsToPageBackground() {
    guard !fitsContent, doc != nil else { return }
    let argb = pageArgb()
    let bg = argb == lastSystemBarBgArgb ? lastSystemBarBg : argb == 0 ? nil : bakeColor(argb)
    if let bg {
      if backgroundColor != bg {
        backgroundColor = bg
        paintedBackground = backgroundColor
      }
      if pageScrollView.backgroundColor != bg { pageScrollView.backgroundColor = bg }
    }
    // Pages under the front one and in other tabs, which no commit reaches otherwise.
    let shown = (version: pageLookVersion?.pointee ?? 0, root: backgroundColor)
    if openPagesShow.map({ $0 != shown }) ?? true {
      openPagesShow = shown
      screenStack?.syncPageBackgrounds()
    }

    syncSharedBarsToFrontPage()

    let prevBg = lastSystemBarBg
    lastSystemBarBgArgb = argb
    lastSystemBarBg = bg

    guard !chromeSyncSuspended, let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    // The page's own screen: its navigation bar follows the page through the screen's
    // navigation item, and the native parts in the page through this view's own style. The host's
    // controller and its other views keep theirs, always. Its view's color and the shared bar's
    // tint do unless it opts in (`syncsHostSystemChrome`).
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
    let style = barStyle()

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
      savedSystemChrome = SavedSystemChrome(
        viewController: vc,
        vcBackgroundColor: vc.view.backgroundColor,
        didMutateVcBackgroundColor: false
      )
    }

    if style != .system, usesPageScrollView, !isHostingExternalHeader, isScreenOf(vc) {
      vc.setContentScrollView(pageScrollView, for: .top)
    }
    setDarkTraits(style == .dark)
    if style == .dark {
      registerWindowTraitObserverIfNeeded()
    } else {
      unregisterWindowTraitObserver()
    }

    if !isHostingExternalHeader {
      // A bar the host styled keeps its title color, button tint and background, unless the host
      // opted in to our styling.
      let hostKeepsItsBar = !syncsHost && BakeHostBar.isStyled(vc.navigationItem, in: nav?.navigationBar)
      if style == .system || hostKeepsItsBar {
        BakeHostBar.giveBack(vc.navigationItem)
      } else if navBarVisible {
        let tint = hostTint(of: nav?.navigationBar, over: style)
        BakeHostBar.replace(
          on: vc.navigationItem,
          standard: style.standardAppearance(tint: tint), scrollEdge: style.scrollEdgeAppearance(tint: tint)
        )
      }
      if let bar = nav?.navigationBar { BakeHostBar.setTint(syncedTint(style, barVisible: navBarVisible), on: bar) }
    }

    if syncsHost, let bg, vc.view.backgroundColor != bg {
      savedSystemChrome?.didMutateVcBackgroundColor = true
      vc.view.backgroundColor = bg
    }
    vc.setNeedsStatusBarAppearanceUpdate()
  }
}
#endif
