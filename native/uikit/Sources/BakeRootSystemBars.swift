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

  static func configureDarkPageBarTextAndButtons(on appearance: UINavigationBarAppearance) {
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
    let rootBgArgb = doc.use { core in bake_native_doc_root_bg_argb(core) }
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
}
#endif
