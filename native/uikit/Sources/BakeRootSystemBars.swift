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

  /// Paints the page's background (`pageBackground`) on `self` and `pageScrollView`, updates
  /// `preferredStatusBarStyle`, and for a full-screen `BakeNativeRootView` (`isScreenOf(vc)`) whose
  /// page needs other colors than the system's bar (`BakeBarStyle`) sets the screen's own
  /// transparent `scrollEdgeAppearance` and translucent `standardAppearance` / `compactAppearance`
  /// (never an opaque flat bar color), and on a dark page `overrideUserInterfaceStyle = .dark`.
  /// Only mutates `nav.navigationBar.tintColor` and `vc.view.backgroundColor` when `syncsHostSystemChrome` is explicitly opted in.
  func syncSystemBarsToPageBackground() {
    guard !fitsContent, let doc else { return }
    let argb = pageBackground(in: doc)
    let bg = argb == lastSystemBarBgArgb ? lastSystemBarBg : argb.map(bakeColor)
    if let bg {
      if backgroundColor != bg {
        backgroundColor = bg
        paintedBackground = backgroundColor
      }
      if pageScrollView.backgroundColor != bg { pageScrollView.backgroundColor = bg }
      // Pages under the front one and in other tabs show the document's background too.
      if lastSystemBarBg != bg { screenStack?.syncPageBackgrounds() }
    }

    syncSharedBarsToFrontPage()
    let style = barStyle()

    let prevBg = lastSystemBarBg
    lastSystemBarBgArgb = argb
    lastSystemBarBg = bg

    guard !chromeSyncSuspended, let vc = hostViewController() else { return }
    guard !vc.isMovingFromParent, !vc.isBeingDismissed else { return }
    // The page's own screen: its navigation bar follows the page through the screen's
    // navigation item, and on a dark page its `overrideUserInterfaceStyle`. The host's view, the shared bar's tint and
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
      savedSystemChrome = SavedSystemChrome(
        viewController: vc,
        vcBackgroundColor: vc.view.backgroundColor,
        didMutateVcBackgroundColor: false,
        overrideUserInterfaceStyle: vc.overrideUserInterfaceStyle,
        didMutateOverrideUserInterfaceStyle: false
      )
    }

    if style != .system, usesPageScrollView, !isHostingExternalHeader, isScreenOf(vc) {
      vc.setContentScrollView(pageScrollView, for: .top)
    }
    // A light page leaves the screen's own style alone: the host's other views there follow it.
    if style == .dark {
      if vc.overrideUserInterfaceStyle != .dark {
        savedSystemChrome?.didMutateOverrideUserInterfaceStyle = true
        vc.overrideUserInterfaceStyle = .dark
      }
      registerWindowTraitObserverIfNeeded()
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
      // A bar the host styled keeps its title color, button tint and background, unless the host
      // opted in to our styling.
      let hostKeepsItsBar = !syncsHost && BakeHostBar.isStyled(vc.navigationItem, in: nav?.navigationBar)
      if style == .system || hostKeepsItsBar {
        BakeHostBar.giveBack(vc.navigationItem)
      } else if navBarVisible {
        BakeHostBar.replace(
          on: vc.navigationItem,
          standard: style.standardAppearance(tint: hostTint(of: nav?.navigationBar)),
          scrollEdge: style.scrollEdgeAppearance(tint: hostTint(of: nav?.navigationBar))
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
