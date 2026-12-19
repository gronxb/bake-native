#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  // MARK: - Pinned Bottom TabBar

  private func findTabBar(in container: UIView, depth: Int = 0) -> BakeTabBarView? {
    if depth > 4 { return nil }
    for sub in container.subviews {
      if let tb = sub as? BakeTabBarView { return tb }
      if let nested = findTabBar(in: sub, depth: depth + 1) { return nested }
    }
    return nil
  }

  private func resolveActiveTabBar() -> BakeTabBarView? {
    if let existing = pinnedTabBar,
       host.tabBarViewCount > 0,
       existing.superview != nil {
      return existing
    }
    pinnedTabBar = nil
    pinnedTabBarOriginalParent = nil
    return findTabBar(in: pageContentView)
  }

  func isActiveTabNavigation(_ nav: UINavigationController?) -> Bool {
    screenStack?.isActiveTabNavigation(nav) ?? false
  }

  func setTabBarHostView(_ hostView: UIView?) {
    let target = (hostView !== self) ? hostView : nil
    if tabBarHostView === target {
      if let target { layoutHostedTabBar(in: target) }
      return
    }
    tabBarHostView = target
    if let target {
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
      }
      let cssChanged = syncEffectiveCssSafeInsets()
      commitViewportIfNeeded(forceCommit: cssChanged)
      target.superview?.layoutIfNeeded()
      target.layoutIfNeeded()
      layoutHostedTabBar(in: target)
    } else {
      if let tabBar = resolveActiveTabBar() {
        tabBar.autoresizingMask = []
        tabBar.isUserInteractionEnabled = true
      }
      layoutPinnedTabBarIfNeeded()
      let cssChanged = syncEffectiveCssSafeInsets()
      commitViewportIfNeeded(forceCommit: cssChanged)
    }
  }

  func layoutHostedTabBar(in hostView: UIView) {
    guard !fitsContent, tabBarHostView === hostView else { return }
    guard let tabBar = resolveActiveTabBar(), !tabBar.isHidden else { return }
    pinnedTabBar = tabBar
    tabBar.bakeIsPinnedChrome = true
    tabBar.isUserInteractionEnabled = false
    tabBar.autoresizingMask = [.flexibleWidth, .flexibleTopMargin]
    if tabBar.superview !== hostView {
      if pinnedTabBarOriginalParent == nil {
        pinnedTabBarOriginalParent = tabBar.superview
        pinnedTabBarOriginalIndex = tabBar.superview?.subviews.firstIndex(of: tabBar) ?? 0
      }
      tabBar.removeFromSuperview()
      hostView.addSubview(tabBar)
    }
    hostView.bringSubviewToFront(tabBar)
    guard hostView.bounds.width > 0, hostView.bounds.height > 0 else { return }
    let barH: CGFloat = 50.0 + safeAreaInsets.bottom
    let targetFrame = CGRect(
      x: 0,
      y: max(0, hostView.bounds.height - barH),
      width: hostView.bounds.width,
      height: barH
    )
    if tabBar.frame != targetFrame {
      tabBar.applyFrame(targetFrame)
    }
  }

  func layoutPinnedTabBarIfNeeded() {
    guard !fitsContent else { return }
    let prevTabBar = pinnedTabBar
    let prevInset = tabBarBottomInset
    if host.tabBarViewCount == 0 && pinnedTabBar == nil {
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
        setNeedsLayout()
      }
      return
    }
    let activeTabBar = resolveActiveTabBar()

    if let hostView = tabBarHostView {
      pinnedTabBar = activeTabBar
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
      }
      if activeTabBar?.isHidden == false {
        layoutHostedTabBar(in: hostView)
      }
      if pinnedTabBar !== prevTabBar || prevInset != 0 {
        setNeedsLayout()
      }
      return
    }

    guard let tabBar = activeTabBar, !tabBar.isHidden else {
      if tabBarBottomInset != 0 {
        tabBarBottomInset = 0
        syncPageScrollBottomInset()
      }
      if pinnedTabBar !== prevTabBar || prevInset != 0 {
        setNeedsLayout()
      }
      return
    }

    tabBar.autoresizingMask = []
    tabBar.isUserInteractionEnabled = true
    if tabBar.superview !== self {
      if pinnedTabBarOriginalParent == nil {
        pinnedTabBarOriginalParent = tabBar.superview
        pinnedTabBarOriginalIndex = tabBar.superview?.subviews.firstIndex(of: tabBar) ?? 0
      }
      tabBar.bakeIsPinnedChrome = true
      tabBar.removeFromSuperview()
      addSubview(tabBar)
    }
    pinnedTabBar = tabBar
    bringSubviewToFront(tabBar)

    let bottomSafe = safeAreaInsets.bottom
    let barH: CGFloat = 50.0 + bottomSafe
    let targetFrame = CGRect(
      x: 0,
      y: max(0, bounds.height - barH),
      width: bounds.width,
      height: barH
    )
    if tabBar.frame != targetFrame {
      tabBar.applyFrame(targetFrame)
    }
    let bottomInset = ignoresSafeArea ? 0 : barH
    if abs(tabBarBottomInset - bottomInset) > 0.5 {
      tabBarBottomInset = bottomInset
      syncPageScrollBottomInset()
    }
    if pinnedTabBar !== prevTabBar || abs(tabBarBottomInset - prevInset) > 0.5 {
      setNeedsLayout()
    }
  }
}
#endif
