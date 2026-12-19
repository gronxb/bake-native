#if canImport(UIKit)
import CBakeNativeRust
import Foundation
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

  // MARK: - Fixed Full-Viewport Scrim & Hoisted Foreground Views

  private func applyFixedHoistedFrame(_ view: UIView, _ rect: CGRect) {
    if let framed = view as? BakeFramedView {
      framed.applyFrame(rect)
    } else {
      bakeApplyFrame(view, rect)
    }
  }

  private func restoreSingleFixedView(
    _ view: UIView,
    originalParent: UIView?,
    originalIndex: Int
  ) {
    let wasInContainer = (fixedOverlayContainer != nil && view.superview === fixedOverlayContainer)
    view.bakeIsHoistedOverlay = false
    view.bakeHoistedOriginOffset = nil
    if wasInContainer {
      view.removeFromSuperview()
      if let origParent = originalParent, (doc == nil || host.findNode(for: view) != nil) {
        let idx = max(0, min(originalIndex, origParent.subviews.count))
        origParent.insertSubview(view, at: idx)
        applyFixedHoistedFrame(view, view.bakeLayoutFrame)
      }
    }
  }

  func teardownFixedOverlay() {
    if let scrim = activeFixedScrimView {
      if let savedBg = savedWrapperScrimBg {
        if scrim.backgroundColor == nil || scrim.backgroundColor == .clear {
          scrim.backgroundColor = savedBg
        }
        savedWrapperScrimBg = nil
      }
      restoreSingleFixedView(
        scrim,
        originalParent: activeFixedScrimOriginalParent,
        originalIndex: activeFixedScrimOriginalIndex
      )
    } else {
      savedWrapperScrimBg = nil
    }

    let sortedForeground = hoistedFixedForegroundViews.sorted { $0.originalIndex < $1.originalIndex }
    for entry in sortedForeground {
      guard let v = entry.view else { continue }
      restoreSingleFixedView(v, originalParent: entry.originalParent, originalIndex: entry.originalIndex)
    }

    hoistedFixedForegroundViews.removeAll()
    activeFixedScrimView = nil
    activeFixedScrimOriginalParent = nil
    activeFixedScrimOriginalIndex = 0
    fixedWrapperBackdropView?.removeFromSuperview()
    fixedWrapperBackdropView = nil
    fixedOverlayContainer?.removeFromSuperview()
    fixedOverlayContainer = nil
    fixedOverlayDismissKeyboardTap = nil
    if usesPageScrollView {
      pageScrollView.applyStickyOffsets()
    }
  }

  func syncFixedWrapperBackdropAlpha() {
    guard let backdrop = fixedWrapperBackdropView, let wrapper = activeFixedScrimView else { return }
    if let bg = wrapper.backgroundColor, bg != .clear {
      savedWrapperScrimBg = bg
      backdrop.backgroundColor = bg
      wrapper.backgroundColor = .clear
    }
    backdrop.alpha = wrapper.alpha
  }

  private func handleTopBandScrimTap() {
    endEditing(true)
    if let scrim = activeFixedScrimView, let node = host.findNode(for: scrim) {
      let tsMs = ProcessInfo.processInfo.systemUptime * 1000.0
      let downPayload: [String: Any] = [
        "pointerId": 1,
        "clientX": 0.0,
        "clientY": 0.0,
        "pageX": 0.0,
        "pageY": 0.0,
        "buttons": 1,
        "pointerType": "touch",
        "timeStamp": tsMs,
      ]
      let upPayload: [String: Any] = [
        "pointerId": 1,
        "clientX": 0.0,
        "clientY": 0.0,
        "pageX": 0.0,
        "pageY": 0.0,
        "buttons": 0,
        "pointerType": "touch",
        "timeStamp": tsMs,
      ]
      host.onDispatchEvent?(node, "pointerdown", 0, downPayload)
      host.onDispatchEvent?(node, "pointerup", 0, upPayload)
      host.onDispatchEvent?(node, "press", 0, nil)
    } else {
      dispatchCloseRequest()
    }
  }

  private func matchesFixedFullViewportScrim(
    _ view: UIView,
    vpW: CGFloat,
    vpH: CGFloat,
    allowZeroAlpha: Bool,
    overrideBg: UIColor? = nil
  ) -> (color: UIColor, baseColor: UIColor)? {
    if view.isHidden { return nil }
    if (view as? BakeView)?.bakePassesPointerThrough == true { return nil }
    guard view.bakeIsFixedPosition else { return nil }
    guard let bg = overrideBg ?? view.backgroundColor, bg != .clear else { return nil }
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
    guard bg.getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
    guard let matched = BakeRootLayoutLogic.matchesFixedScrimMetrics(
      frame: view.frame,
      layoutFrame: view.bakeLayoutFrame,
      viewportWidth: vpW,
      viewportHeight: vpH,
      viewAlpha: view.alpha,
      allowZeroAlpha: allowZeroAlpha,
      bgRed: r,
      bgGreen: g,
      bgBlue: b,
      bgAlpha: a
    ) else { return nil }
    let baseColor = UIColor(red: r, green: g, blue: b, alpha: matched.baseAlpha)
    let effectiveColor = UIColor(red: r, green: g, blue: b, alpha: matched.effectiveAlpha)
    return (effectiveColor, baseColor)
  }

  private func findFixedFullViewportScrim(
    in container: UIView,
    depth: Int = 0
  ) -> (view: UIView, color: UIColor, baseColor: UIColor)? {
    if depth > 4 { return nil }
    let safeFrame = effectiveSafeFrame()
    let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
    let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
    guard vpW > 1 && vpH > 1 else { return nil }
    let allowZeroAlpha = (doc != nil && bake_doc_has_active_motion(doc!) != 0)

    if depth == 0,
       container === pageContentView,
       let active = activeFixedScrimView,
       let hostOverlay = fixedOverlayContainer,
       active.superview === hostOverlay,
       !active.isHidden,
       (doc == nil || host.findNode(for: active) != nil)
    {
      let overrideBg = fixedWrapperBackdropView != nil ? savedWrapperScrimBg : nil
      if let matched = matchesFixedFullViewportScrim(
        active,
        vpW: vpW,
        vpH: vpH,
        allowZeroAlpha: allowZeroAlpha,
        overrideBg: overrideBg
      ) {
        return (active, matched.color, matched.baseColor)
      }
    }

    for sub in container.subviews.reversed() {
      if let matched = matchesFixedFullViewportScrim(
        sub,
        vpW: vpW,
        vpH: vpH,
        allowZeroAlpha: allowZeroAlpha
      ) {
        return (sub, matched.color, matched.baseColor)
      }
      if let nested = findFixedFullViewportScrim(in: sub, depth: depth + 1) {
        return nested
      }
    }
    return nil
  }

  func findFixedFullViewportScrimColor(in container: UIView, depth: Int = 0) -> UIColor? {
    findFixedFullViewportScrim(in: container, depth: depth)?.color
  }

  private func ensureFixedOverlayContainer(in hostContainer: UIView) -> UIView {
    let container = fixedOverlayContainer ?? {
      let v = BakePassThroughContainerView()
      observeActivePress(in: v, surface: .page)
      v.backgroundColor = .clear
      v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      let dismissKb = BakeDismissKeyboardTapGesture { [weak v] _ in
        v?.endEditing(true)
      }
      v.addGestureRecognizer(dismissKb)
      fixedOverlayDismissKeyboardTap = dismissKb
      fixedOverlayContainer = v
      return v
    }()
    if container.superview !== hostContainer {
      hostContainer.addSubview(container)
    }
    if container.frame != hostContainer.bounds {
      container.frame = hostContainer.bounds
    }
    hostContainer.bringSubviewToFront(container)
    return container
  }

  func computeFixedHoistedOriginOffset(
    for view: UIView,
    originalParent: UIView?,
    rootOrigin: CGPoint,
    hostHeight: CGFloat,
    allowLandscapeBottomAdjustment: Bool
  ) -> CGPoint {
    let parentOffset: CGPoint
    if let origParent = originalParent, origParent.isDescendant(of: pageContentView) {
      parentOffset = pageContentView.convert(CGPoint.zero, from: origParent)
    } else {
      parentOffset = .zero
    }
    let raw = (view.bakeLayoutFrame.width > 0 || view.bakeLayoutFrame.height > 0)
      ? view.bakeLayoutFrame
      : view.frame
    return BakeRootLayoutLogic.computeFixedHoistedOriginOffset(
      rawFrame: raw,
      parentOffset: parentOffset,
      rootOrigin: rootOrigin,
      hostHeight: hostHeight,
      isFixedPosition: view.bakeIsFixedPosition,
      isAccessibilityModal: view.accessibilityViewIsModal,
      allowLandscapeBottomAdjustment: allowLandscapeBottomAdjustment
    )
  }

  func syncFixedScrimTopBand() {
    guard !fitsContent,
          window != nil,
          host.fixedViewCount > 0,
          let match = findFixedFullViewportScrim(in: pageContentView),
          let hostContainer = overlayHostContainer() else
    {
      if fixedOverlayContainer != nil || activeFixedScrimView != nil {
        teardownFixedOverlay()
      }
      return
    }
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let rootOrigin = hostContainer.convert(viewportView.frame.origin, from: self)
    let needsHoist = BakeRootLayoutLogic.needsFixedScrimHoist(
      rootOrigin: rootOrigin,
      viewportBounds: viewportView.bounds.size,
      rootBounds: bounds.size,
      hostBounds: hostContainer.bounds.size,
      usesPageScrollView: usesPageScrollView,
      pageScrollFrameMatchesRootBounds: pageScrollView.frame == bounds
    )
    guard needsHoist else {
      if fixedOverlayContainer != nil || activeFixedScrimView != nil {
        teardownFixedOverlay()
      }
      return
    }

    let isLeafScrim = !match.view.subviews.contains { !($0 is BakeDecorationView) }
    if activeFixedScrimView != nil {
      let switchedView = activeFixedScrimView !== match.view
      let switchedMode = (isLeafScrim && fixedWrapperBackdropView != nil)
        || (!isLeafScrim && fixedWrapperBackdropView == nil)
      if switchedView || switchedMode {
        teardownFixedOverlay()
      }
    }

    let container = ensureFixedOverlayContainer(in: hostContainer)

    if isLeafScrim {
      syncLeafFixedScrim(
        match: match,
        container: container,
        hostContainer: hostContainer,
        rootOrigin: rootOrigin
      )
    } else {
      syncWrapperFixedScrim(
        match: match,
        container: container,
        hostContainer: hostContainer,
        rootOrigin: rootOrigin
      )
    }
  }

  private func syncLeafFixedScrim(
    match: (view: UIView, color: UIColor, baseColor: UIColor),
    container: UIView,
    hostContainer: UIView,
    rootOrigin: CGPoint
  ) {
    if activeFixedScrimView !== match.view {
      let origParent = match.view.superview
      let origIndex = origParent?.subviews.firstIndex(of: match.view) ?? 0
      var initialSiblings: [(UIView, Int)] = []
      if let origParent, origIndex + 1 < origParent.subviews.count {
        for idx in (origIndex + 1)..<origParent.subviews.count {
          let sib = origParent.subviews[idx]
          if !sib.isHidden && (sib.bakeIsFixedPosition || sib.accessibilityViewIsModal) {
            initialSiblings.append((sib, idx))
          }
        }
      }
      activeFixedScrimView = match.view
      activeFixedScrimOriginalParent = origParent
      activeFixedScrimOriginalIndex = origIndex
      match.view.bakeIsHoistedOverlay = true
      match.view.bakeHoistedOriginOffset = nil
      match.view.bakeStickyOffset = .zero
      match.view.removeFromSuperview()
      container.insertSubview(match.view, at: 0)

      for (sib, idx) in initialSiblings {
        sib.bakeIsHoistedOverlay = true
        sib.bakeStickyOffset = .zero
        sib.removeFromSuperview()
        container.addSubview(sib)
        hoistedFixedForegroundViews.append(
          HoistedFixedEntry(view: sib, originalParent: origParent, originalIndex: idx)
        )
      }
    } else {
      if match.view.superview !== container {
        match.view.removeFromSuperview()
        container.insertSubview(match.view, at: 0)
      }
      match.view.bakeIsHoistedOverlay = true
      match.view.bakeHoistedOriginOffset = nil
      match.view.bakeStickyOffset = .zero

      // Prune removed, hidden, or demoted foreground siblings.
      var kept: [HoistedFixedEntry] = []
      for entry in hoistedFixedForegroundViews {
        guard let v = entry.view else { continue }
        if v.superview !== container {
          continue
        }
        if v.isHidden || (!v.bakeIsFixedPosition && !v.accessibilityViewIsModal) {
          restoreSingleFixedView(v, originalParent: entry.originalParent, originalIndex: entry.originalIndex)
          continue
        }
        kept.append(entry)
      }
      hoistedFixedForegroundViews = kept

      // Pick up any foreground fixed/modal siblings mounted or unhidden after initial hoist.
      if let origParent = activeFixedScrimOriginalParent {
        let startIdx = min(activeFixedScrimOriginalIndex, origParent.subviews.count)
        if startIdx < origParent.subviews.count {
          var newlyFound: [(UIView, Int)] = []
          for idx in startIdx..<origParent.subviews.count {
            let sib = origParent.subviews[idx]
            if sib !== match.view,
               !sib.isHidden,
               (sib.bakeIsFixedPosition || sib.accessibilityViewIsModal),
               !hoistedFixedForegroundViews.contains(where: { $0.view === sib })
            {
              newlyFound.append((sib, idx + 1))
            }
          }
          for (sib, origIdx) in newlyFound {
            sib.bakeIsHoistedOverlay = true
            sib.bakeStickyOffset = .zero
            sib.removeFromSuperview()
            container.addSubview(sib)
            hoistedFixedForegroundViews.append(
              HoistedFixedEntry(view: sib, originalParent: origParent, originalIndex: origIdx)
            )
          }
        }
      }
    }

    applyFixedHoistedFrame(match.view, container.bounds)
    container.sendSubviewToBack(match.view)
    if let blurLayer = bakeBackdropBlurLayer(of: match.view, create: false) {
      blurLayer.removeFromSuperlayer()
      container.layer.insertSublayer(blurLayer, below: match.view.layer)
    }

    for entry in hoistedFixedForegroundViews {
      guard let v = entry.view, v.superview === container else { continue }
      let raw = (v.bakeLayoutFrame.width > 0 || v.bakeLayoutFrame.height > 0)
        ? v.bakeLayoutFrame
        : v.frame
      let offset = computeFixedHoistedOriginOffset(
        for: v,
        originalParent: entry.originalParent,
        rootOrigin: rootOrigin,
        hostHeight: hostContainer.bounds.height,
        allowLandscapeBottomAdjustment: true
      )
      v.bakeIsHoistedOverlay = true
      v.bakeHoistedOriginOffset = offset
      v.bakeStickyOffset = .zero
      applyFixedHoistedFrame(v, raw.offsetBy(dx: offset.x, dy: offset.y))
      container.bringSubviewToFront(v)
    }
    let scrimPassingThrough = (match.view as? BakeView)?.bakePassesPointerThrough == true
    container.isUserInteractionEnabled = !(scrimPassingThrough && hoistedFixedForegroundViews.isEmpty)
  }

  private func syncWrapperFixedScrim(
    match: (view: UIView, color: UIColor, baseColor: UIColor),
    container: UIView,
    hostContainer: UIView,
    rootOrigin: CGPoint
  ) {
    container.isUserInteractionEnabled = true
    // Wrapper scrim fallback: match.view has children, so mount a single full-screen backdrop
    // behind match.view and clear match.view's own background to prevent double-darkening.
    let backdrop = fixedWrapperBackdropView ?? {
      let v = UIView()
      v.isUserInteractionEnabled = true
      v.isAccessibilityElement = false
      v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      let tap = BakeNativeTapGesture { [weak self] _ in
        self?.handleTopBandScrimTap()
      }
      v.addGestureRecognizer(tap)
      fixedWrapperBackdropView = v
      return v
    }()
    backdrop.frame = container.bounds
    backdrop.backgroundColor = match.baseColor
    backdrop.alpha = match.view.alpha
    if backdrop.superview !== container {
      container.insertSubview(backdrop, at: 0)
    }

    if activeFixedScrimView !== match.view {
      let origParent = match.view.superview
      let origIndex = origParent?.subviews.firstIndex(of: match.view) ?? 0
      savedWrapperScrimBg = match.view.backgroundColor
      activeFixedScrimView = match.view
      activeFixedScrimOriginalParent = origParent
      activeFixedScrimOriginalIndex = origIndex
      match.view.backgroundColor = .clear
      match.view.bakeIsHoistedOverlay = true
      match.view.bakeStickyOffset = .zero
      match.view.removeFromSuperview()
      container.addSubview(match.view)
    } else if match.view.superview !== container {
      match.view.removeFromSuperview()
      container.addSubview(match.view)
    }

    let raw = (match.view.bakeLayoutFrame.width > 0 || match.view.bakeLayoutFrame.height > 0)
      ? match.view.bakeLayoutFrame
      : match.view.frame
    let offset = computeFixedHoistedOriginOffset(
      for: match.view,
      originalParent: activeFixedScrimOriginalParent,
      rootOrigin: rootOrigin,
      hostHeight: hostContainer.bounds.height,
      allowLandscapeBottomAdjustment: false
    )
    match.view.bakeIsHoistedOverlay = true
    match.view.bakeHoistedOriginOffset = offset
    match.view.bakeStickyOffset = .zero
    applyFixedHoistedFrame(match.view, raw.offsetBy(dx: offset.x, dy: offset.y))
    syncFixedWrapperBackdropAlpha()
    container.sendSubviewToBack(backdrop)
    container.bringSubviewToFront(match.view)
  }
}
#endif
