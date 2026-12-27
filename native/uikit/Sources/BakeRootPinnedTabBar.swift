#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  // MARK: - Pinned Bottom TabBar

  /// The bar that shows in the root, or in a `page` that the host's navigation controller shows: the ones under `content`
  /// and the ones that were pinned there. A hidden one keeps its place at the bottom until another one shows.
  func activeTabBar(_ current: BakeTabBarView?, in content: UIView, page: BakePageController? = nil) -> BakeTabBarView? {
    let bars = host.tabBars.lazy.filter {
      $0.superview != nil && ($0.bakeIsPinnedChrome ? $0.page === page : $0.isDescendant(of: content))
    }
    let current = bars.first { $0 === current }
    if let current, !current.isHidden { return current }
    return bars.first { !$0.isHidden } ?? current
  }

  private func resolveActiveTabBar() -> BakeTabBarView? {
    let bar = activeTabBar(pinnedTabBar, in: pageContentView)
    if bar == nil { pinnedTabBar = nil }
    return bar
  }

  /// Puts a bar at the bottom of `place`, over everything in it. Returns its height.
  @discardableResult
  func pin(_ tabBar: BakeTabBarView, in place: UIView, page: BakePageController? = nil, safeBottom: CGFloat) -> CGFloat {
    tabBar.page = page
    tabBar.bakeIsPinnedChrome = true
    if tabBar.superview !== place {
      tabBar.removeFromSuperview()
      place.addSubview(tabBar)
    }
    place.bringSubviewToFront(tabBar)
    let height: CGFloat = 50.0 + safeBottom
    guard place.bounds.width > 0, place.bounds.height > 0 else { return height }
    let frame = CGRect(x: 0, y: max(0, place.bounds.height - height), width: place.bounds.width, height: height)
    if tabBar.frame != frame { tabBar.applyFrame(frame) }
    return height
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
      commitViewportIfNeeded(notifySafeAreaChange: false)
      target.superview?.layoutIfNeeded()
      target.layoutIfNeeded()
      layoutHostedTabBar(in: target)
    } else {
      if let tabBar = resolveActiveTabBar() {
        tabBar.autoresizingMask = []
        tabBar.isUserInteractionEnabled = true
      }
      layoutPinnedTabBarIfNeeded()
      commitViewportIfNeeded(notifySafeAreaChange: false)
    }
  }

  func layoutHostedTabBar(in hostView: UIView) {
    guard !fitsContent, tabBarHostView === hostView else { return }
    // A page with a bar of its own shows that one.
    guard !host.tabBars.contains(where: { $0.superview === hostView && $0.page != nil && !$0.isHidden }) else { return }
    guard let tabBar = resolveActiveTabBar(), !tabBar.isHidden else { return }
    pinnedTabBar = tabBar
    tabBar.isUserInteractionEnabled = false
    tabBar.autoresizingMask = [.flexibleWidth, .flexibleTopMargin]
    pin(tabBar, in: hostView, safeBottom: safeAreaInsets.bottom)
  }

  func layoutPinnedTabBarIfNeeded() {
    guard !fitsContent else { return }
    let prevTabBar = pinnedTabBar
    let prevInset = tabBarBottomInset
    if host.tabBars.isEmpty && pinnedTabBar == nil {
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
    pinnedTabBar = tabBar
    let barH = pin(tabBar, in: self, safeBottom: safeAreaInsets.bottom)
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
