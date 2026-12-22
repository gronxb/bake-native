#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeNativeRootView {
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
      if let origParent = originalParent, (host.applyingPatch || doc == nil || host.findNode(for: view) != nil) {
        let count = (origParent as? BakeView)?.plainSubviewCount ?? origParent.subviews.count
        let idx = max(0, min(originalIndex, count))
        origParent.insertSubview(view, at: idx)
        applyFixedHoistedFrame(view, view.bakeLayoutFrame)
      }
    }
  }

  // Core link indices still count the siblings hoisted above the navigation bar.
  // Keep them mounted (a dialog may own the first responder) and shift their saved
  // slots in place. Decorations only exist in UIKit, outside the core index space.
  func fixedParentInsertionIndex(_ index: Int, in parent: UIView) -> Int {
    guard activeFixedScrimOriginalParent === parent else { return index }
    guard (parent as? BakeView)?.plainSubviewCount != nil else {
      restoreFixedSubviews()
      return index
    }
    var local = index
    if activeFixedScrimOriginalIndex < index { local -= 1 }
    else { activeFixedScrimOriginalIndex += 1 }
    for i in hoistedFixedForegroundViews.indices {
      if hoistedFixedForegroundViews[i].originalIndex < index { local -= 1 }
      else { hoistedFixedForegroundViews[i].originalIndex += 1 }
    }
    return local
  }

  func willRemoveFixedSibling(_ child: UIView, from parent: UIView) {
    guard activeFixedScrimOriginalParent === parent else { return }
    if child === activeFixedScrimView {
      restoreFixedSubviews()
    } else if let slot = hoistedFixedForegroundViews.firstIndex(where: { $0.view === child }) {
      hoistedFixedForegroundViews.remove(at: slot)
      for i in slot..<hoistedFixedForegroundViews.count {
        hoistedFixedForegroundViews[i].originalIndex -= 1
      }
    } else if let local = parent.subviews.firstIndex(of: child) {
      if local < activeFixedScrimOriginalIndex { activeFixedScrimOriginalIndex -= 1 }
      for i in hoistedFixedForegroundViews.indices {
        // The scrim and i preceding foreground views are absent from the parent.
        if local < hoistedFixedForegroundViews[i].originalIndex - 1 - i {
          hoistedFixedForegroundViews[i].originalIndex -= 1
        }
      }
    }
  }

  private func restoreFixedSubviews() {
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

    for entry in hoistedFixedForegroundViews {
      guard let v = entry.view else { continue }
      restoreSingleFixedView(v, originalParent: entry.originalParent, originalIndex: entry.originalIndex)
    }

    hoistedFixedForegroundViews.removeAll(keepingCapacity: true)
    activeFixedScrimView = nil
    activeFixedScrimOriginalParent = nil
    activeFixedScrimOriginalIndex = 0
    fixedWrapperBackdropView?.removeFromSuperview()
    fixedWrapperBackdropView = nil
  }

  func teardownFixedOverlay() {
    restoreFixedSubviews()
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

  private func handleTopBandScrimTap(_ gesture: UIGestureRecognizer? = nil) {
    endEditing(true)
    if let scrim = activeFixedScrimView, let node = host.findNode(for: scrim) {
      let tsMs = ProcessInfo.processInfo.systemUptime * 1000.0
      let rootOrigin = window.map { convert(pageViewportOrigin, to: $0) } ?? .zero
      let gestureLoc = window.flatMap { win in gesture.map { $0.location(in: win) } }
      let coords = BakeRootLayoutLogic.resolveTopBandScrimTapCoords(
        gestureLocationInWindow: gestureLoc,
        rootWindowOrigin: rootOrigin,
        scrollOffset: pageScrollOffset
      )
      let cx = Double(coords.client.x)
      let cy = Double(coords.client.y)
      let px = Double(coords.page.x)
      let py = Double(coords.page.y)
      let downPayload: [String: Any] = [
        "pointerId": 1,
        "clientX": cx,
        "clientY": cy,
        "pageX": px,
        "pageY": py,
        "buttons": 1,
        "pointerType": "touch",
        "timeStamp": tsMs,
      ]
      let upPayload: [String: Any] = [
        "pointerId": 1,
        "clientX": cx,
        "clientY": cy,
        "pageX": px,
        "pageY": py,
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

  func findFixedFullViewportScrim(
    in container: UIView,
    depth: Int = 0
  ) -> (view: UIView, color: UIColor, baseColor: UIColor)? {
    if depth > 4 { return nil }
    let safeFrame = effectiveSafeFrame()
    let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
    let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
    guard vpW > 1 && vpH > 1 else { return nil }
    let allowZeroAlpha = (doc != nil && bake_native_doc_has_active_motion(doc!) != 0)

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

  var pageViewportView: UIView {
    usesPageScrollView ? pageScrollView : pageContentView
  }

  /// Single-source conversion of the root's page viewport origin into `target` coordinates.
  func pageViewportOrigin(in target: UIView) -> CGPoint {
    target.convert(pageViewportView.frame.origin, from: self)
  }

  func hostChromeAllowedInsets(in hostContainer: UIView) -> BakeRootInsets {
    let hostSafe = hostContainer.safeAreaInsets
    let vc = nearestViewController()
    let vcSafe = vc?.viewIfLoaded?.safeAreaInsets ?? .zero
    var insets = BakeRootInsets(
      top: max(hostSafe.top, vcSafe.top),
      left: max(hostSafe.left, vcSafe.left),
      bottom: max(hostSafe.bottom, vcSafe.bottom),
      right: max(hostSafe.right, vcSafe.right)
    )
    if let nav = vc?.navigationController,
       !nav.isNavigationBarHidden,
       let barSuper = nav.navigationBar.superview
    {
      let navFrame = hostContainer.convert(nav.navigationBar.frame, from: barSuper)
      BakeRootLayoutLogic.accumulateHostBarInset(
        barFrameInHost: navFrame,
        hostBounds: hostContainer.bounds.size,
        into: &insets
      )
    }
    if let tab = vc?.tabBarController,
       !tab.tabBar.isHidden,
       let barSuper = tab.tabBar.superview
    {
      let tabFrame = hostContainer.convert(tab.tabBar.frame, from: barSuper)
      BakeRootLayoutLogic.accumulateHostBarInset(
        barFrameInHost: tabFrame,
        hostBounds: hostContainer.bounds.size,
        into: &insets
      )
    }
    return insets
  }

  func isFullScreenInHost(_ hostContainer: UIView) -> Bool {
    let rootFrameInHost = hostContainer.convert(bounds, from: self)
    return BakeRootLayoutLogic.isFullScreenHostRoot(
      rootFrameInHost: rootFrameInHost,
      hostBounds: hostContainer.bounds.size,
      allowedChromeInsets: hostChromeAllowedInsets(in: hostContainer),
      fitsContent: fitsContent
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
    let viewportView = pageViewportView
    let rootOrigin = pageViewportOrigin(in: hostContainer)
    let rootFrameInHost = hostContainer.convert(bounds, from: self)
    let needsHoist = BakeRootLayoutLogic.needsFixedScrimHoist(
      rootOrigin: rootOrigin,
      viewportBounds: viewportView.bounds.size,
      rootBounds: bounds.size,
      hostBounds: hostContainer.bounds.size,
      usesPageScrollView: usesPageScrollView,
      pageScrollFrameMatchesRootBounds: pageScrollView.frame == bounds,
      rootFrameInHost: rootFrameInHost,
      allowedChromeInsets: hostChromeAllowedInsets(in: hostContainer),
      fitsContent: fitsContent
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
      activeFixedScrimOriginalParent = match.view.superview
      activeFixedScrimOriginalIndex = match.view.superview?.subviews.firstIndex(of: match.view) ?? 0
      activeFixedScrimView = match.view
    }
    match.view.bakeIsHoistedOverlay = true
    match.view.bakeHoistedOriginOffset = nil
    match.view.bakeStickyOffset = .zero
    if match.view.superview !== container {
      container.insertSubview(match.view, at: 0)
    }

    // Keep the projected siblings in core order even when a middle sibling
    // becomes visible. The scrim and already hoisted siblings occupy saved slots.
    if let parent = activeFixedScrimOriginalParent {
      func foreground(_ view: UIView) -> Bool {
        !view.isHidden && (view.bakeIsFixedPosition || view.accessibilityViewIsModal)
      }
      for i in hoistedFixedForegroundViews.indices.reversed() {
        let entry = hoistedFixedForegroundViews[i]
        if let view = entry.view, view.superview === container {
          if foreground(view) { continue }
          restoreSingleFixedView(view, originalParent: parent, originalIndex: entry.originalIndex - 1 - i)
        }
        hoistedFixedForegroundViews.remove(at: i)
      }
      var slot = 0
      var originalIndex = activeFixedScrimOriginalIndex + 1
      for sibling in parent.subviews.dropFirst(activeFixedScrimOriginalIndex) {
        while slot < hoistedFixedForegroundViews.count,
              hoistedFixedForegroundViews[slot].originalIndex == originalIndex {
          slot += 1
          originalIndex += 1
        }
        defer { originalIndex += 1 }
        guard foreground(sibling) else { continue }
        sibling.bakeIsHoistedOverlay = true
        sibling.bakeStickyOffset = .zero
        container.insertSubview(sibling, at: slot + 1)
        hoistedFixedForegroundViews.insert(
          HoistedFixedEntry(view: sibling, originalParent: parent, originalIndex: originalIndex), at: slot
        )
        slot += 1
      }
    }
    applyFixedHoistedFrame(match.view, container.bounds)
    bakeLayoutBackdropBlurLayer(of: match.view)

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
      let tap = BakeNativeTapGesture { [weak self] gesture in
        self?.handleTopBandScrimTap(gesture)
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
