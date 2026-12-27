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

  /// Paints the color of the root's own page around it, where the page does not reach: under the
  /// status bar, and while it is pulled past its end. The core names it, so it is the color the bars
  /// were chosen for. A page without one gets its canvas, or shows the color the host app gave this
  /// view, and the answer is nil.
  private func paintAroundOwnPage() -> UIColor? {
    let look = pageLook(nil, bar: nil)
    let argb = argbBehind(look)
    let color = argb == 0 ? nil : bakeColor(argb)
    let before = backgroundColor
    if let color, before != color {
      backgroundColor = color
      background.painted(backgroundColor, over: before)
    } else if color == nil {
      let hosts = background.uncovered(from: before)
      if before != hosts { backgroundColor = hosts }
    }
    // Ours: no reason to work the bars out again.
    if backgroundColor != before { syncedBars?.look.rootColor = backgroundColor }
    // It lies over this view, so it has no color where the host's shows.
    if pageScrollView.backgroundColor != color { pageScrollView.backgroundColor = color }
    return look.page_argb == 0 ? nil : color
  }

  /// A pushed page starts to leave: the root's page may have changed under it.
  func paintAroundOwnPageIfSeen() {
    guard !fitsContent, let vc = hostViewController(), isOnTop(vc) else { return }
    _ = paintAroundOwnPage()
  }

  /// Paints the page's color around it, updates `preferredStatusBarStyle` and the tab bar, and for a
  /// full-screen `BakeNativeRootView` (`isScreenOf(vc)`) whose page needs other colors than the
  /// system's bar (`BakeBarStyle`) sets the screen's own transparent `scrollEdgeAppearance` and
  /// translucent `standardAppearance` / `compactAppearance` (never an opaque flat bar color), and on
  /// a dark page makes `self` dark (`setDarkTraits`).
  /// Only mutates `nav.navigationBar.tintColor` and `vc.view.backgroundColor` when `syncsHostSystemChrome` is explicitly opted in.
  ///
  /// Every commit calls it, and one that changed nothing of `BakeBarInputs` ends at the comparison.
  func syncSystemBarsToPageBackground() {
    guard !fitsContent, doc != nil else { return }
    let front = screenStack?.frontPage
    let host = hostViewController()
    let inputs = barInputs(front: front, host: host)
    guard inputs != syncedBars else { return }
    syncedBars = inputs

    // The bars first: the core's answer about a bar holds the page's color too.
    syncSharedBars(front: front, ownScreen: inputs.isScreen ? host : nil)
    let prevBg = lastSystemBarBg
    if host == nil || inputs.isOnTop { lastSystemBarBg = paintAroundOwnPage() }
    let bg = lastSystemBarBg

    guard let vc = host, !inputs.isHeld else { return }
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
    guard inputs.isOnTop else { return }
    let style = barStyle()

    let navBarVisible = inputs.navBarIsVisible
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
