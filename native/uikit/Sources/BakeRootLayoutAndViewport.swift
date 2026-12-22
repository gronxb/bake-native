#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension UIEdgeInsets {
  var bakeRootInsets: BakeRootInsets {
    BakeRootInsets(top: top, left: left, bottom: bottom, right: right)
  }
}

extension BakeRootInsets {
  var uiEdgeInsets: UIEdgeInsets {
    UIEdgeInsets(top: top, left: left, bottom: bottom, right: right)
  }
}

extension BakeNativeRootView {
  func edgeInsetsEqual(_ a: UIEdgeInsets, _ b: UIEdgeInsets) -> Bool {
    BakeRootInsets.insetsEqual(a.bakeRootInsets, b.bakeRootInsets)
  }

  /// The insets the page box keeps clear. The bottom is never one of them: the page runs to
  /// the bottom edge, under the home indicator, as a page does in mobile Safari, and
  /// env(safe-area-inset-bottom) (`cssSafeInsets()`) tells it how much to clear.
  func effectiveLayoutSafeInsets() -> UIEdgeInsets {
    BakeRootLayoutLogic.effectiveLayoutSafeInsets(
      fitsContent: fitsContent,
      ignoresSafeArea: ignoresSafeArea,
      isHostingExternalHeader: isHostingExternalHeader,
      safeAreaInsets: safeAreaInsets.bakeRootInsets
    ).uiEdgeInsets
  }

  /// env(safe-area-inset-*): the part of the page box under system chrome. The sides the host
  /// insets (`effectiveLayoutSafeInsets()`) are 0; a pinned tab bar covers the bottom itself.
  func cssSafeInsets() -> UIEdgeInsets {
    let hasVisibleTabBar = tabBarHostView == nil && pinnedTabBar?.isHidden == false
    return BakeRootLayoutLogic.cssSafeInsets(
      ignoresSafeArea: ignoresSafeArea,
      hasVisibleTabBar: hasVisibleTabBar,
      safeAreaInsets: safeAreaInsets.bakeRootInsets
    ).uiEdgeInsets
  }

  func effectiveSafeFrame(insets: UIEdgeInsets? = nil) -> CGRect {
    let eff = (insets ?? effectiveLayoutSafeInsets()).bakeRootInsets
    return BakeRootLayoutLogic.effectiveSafeFrame(boundsSize: bounds.size, insets: eff)
  }

  @discardableResult
  func syncEffectiveCssSafeInsets() -> Bool {
    guard !fitsContent, !hasExplicitSafeAreaInsets, let doc else { return false }
    let target = cssSafeInsets()
    guard !edgeInsetsEqual(target, lastReportedCssSafeInsets) else { return false }
    lastReportedCssSafeInsets = target
    bake_native_doc_set_root_insets(doc, Float(target.top), Float(target.right), Float(target.bottom), Float(target.left))
    return true
  }

  func applyPageContainerFrames(safeFrame: CGRect) {
    if usesPageScrollView {
      if pageScrollView.frame != safeFrame {
        pageScrollView.frame = safeFrame
      }
      let targetW = max(safeFrame.width, pageScrollView.contentSize.width)
      let targetH = max(safeFrame.height, pageScrollView.contentSize.height)
      let targetContentFrame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
      if pageContentView.frame != targetContentFrame {
        pageContentView.frame = targetContentFrame
      }
    } else if pageContentView.frame != safeFrame {
      pageContentView.frame = safeFrame
    }
  }

  /// Called by hosted screen-stack pages (`BakePageController`) when their safe-area insets
  /// change (e.g. a 180-degree landscape flip while a pushed page covers the root VC).
  func syncSafeAreaFromHostedPage() {
    updateSafeAreaAndLayoutIfNeeded()
  }

  func updateSafeAreaAndLayoutIfNeeded() {
    let cssChanged = syncEffectiveCssSafeInsets()
    let nextInsets = effectiveLayoutSafeInsets()
    let layoutInsetsChanged = !edgeInsetsEqual(nextInsets, appliedLayoutSafeInsets)
    if layoutInsetsChanged {
      appliedLayoutSafeInsets = nextInsets
      let safeFrame = effectiveSafeFrame(insets: nextInsets)
      applyPageContainerFrames(safeFrame: safeFrame)
      setNeedsLayout()
    }
    if layoutInsetsChanged || cssChanged {
      if bounds.width > 0 && bounds.height > 0 {
        commitViewportIfNeeded(forceCommit: true, notifySafeAreaChange: true)
      }
      sendEvent("safeArea")
    }
  }

  func syncPageContainerHierarchy() {
    let effInsets = effectiveLayoutSafeInsets()
    appliedLayoutSafeInsets = effInsets
    let safeFrame = effectiveSafeFrame(insets: effInsets)
    if usesPageScrollView {
      clipsToBounds = false
      pageScrollView.autoresizingMask = []
      pageScrollView.frame = safeFrame
      pageScrollView.bounces = true
      pageScrollView.panGestureRecognizer.isEnabled = true
      if pageScrollView.superview !== self {
        insertSubview(pageScrollView, at: 0)
      }
      if pageContentView.superview !== pageScrollView {
        pageContentView.removeFromSuperview()
        pageScrollView.addSubview(pageContentView)
      }
      pageContentView.autoresizingMask = []
      let targetW = max(safeFrame.width, pageScrollView.contentSize.width)
      let targetH = max(safeFrame.height, pageScrollView.contentSize.height)
      pageContentView.frame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
    } else {
      clipsToBounds = true
      pageScrollView.isScrollEnabled = false
      pageScrollView.alwaysBounceVertical = false
      pageScrollView.alwaysBounceHorizontal = false
      pageScrollView.bounces = false
      pageScrollView.panGestureRecognizer.isEnabled = false
      if pageContentView.superview !== self {
        pageContentView.removeFromSuperview()
        insertSubview(pageContentView, at: 0)
      }
      pageContentView.autoresizingMask = []
      pageContentView.frame = safeFrame
      if pageScrollView.superview != nil {
        pageScrollView.removeFromSuperview()
      }
      if let vc = nearestViewController(), vc.contentScrollView(for: .top) === pageScrollView {
        vc.setContentScrollView(nil, for: .top)
      }
    }
  }

  @discardableResult
  func syncJsScreenMetrics(rt: OpaquePointer, force: Bool = false) -> Bool {
    let winScreen = window?.windowScene?.screen ?? window?.screen
    guard let metrics = BakeRootLayoutLogic.resolveScreenMetrics(
      windowScreenBounds: winScreen?.bounds,
      windowScreenScale: winScreen?.scale,
      mainScreenBounds: UIScreen.main.bounds,
      mainScreenScale: UIScreen.main.scale
    ) else { return false }
    let changed = BakeRootLayoutLogic.screenMetricsChanged(metrics, previous: lastReportedScreenMetrics)
    guard force || changed else { return false }
    lastReportedScreenMetrics = metrics
    let payload: [String: Any] = [
      "width": Double(metrics.width),
      "height": Double(metrics.height),
      "scale": Double(metrics.scale),
    ]
    let raw = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(raw) }
    "__bnScreenMetrics".withCString { bake_jsi_set_global(rt, $0, raw) }
    return changed
  }

  func commitViewportIfNeeded(forceCommit: Bool = false, notifySafeAreaChange: Bool = false) {
    let safeFrame = effectiveSafeFrame()
    guard safeFrame.width > 0, let doc else { return }
    if window != nil && pendingDeferredHermes
      && BakeRootLayoutLogic.hasUsableLayoutSize(boundsSize: bounds.size, fitsContent: fitsContent)
    {
      scheduleHermesAfterFirstFrame()
    }

    let screenBounds = (window?.windowScene?.screen ?? window?.screen ?? UIScreen.main).bounds
    let effectiveHeight = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: safeFrame.height,
      fitsContent: fitsContent,
      screenHeight: screenBounds.height,
      hasPinnedTabBarInRoot: pinnedTabBar != nil && tabBarHostView == nil,
      tabBarBottomInset: tabBarBottomInset
    )
    guard effectiveHeight > 0 else { return }

    let nextViewport = CGSize(width: safeFrame.width, height: effectiveHeight)
    let sizeChanged = BakeRootLayoutLogic.viewportSizeChanged(
      next: nextViewport,
      previous: viewportSize,
      fitsContent: fitsContent
    )
    let screenChanged = runtime.map { syncJsScreenMetrics(rt: $0) } ?? false
    guard sizeChanged || forceCommit else {
      layoutPinnedTabBarIfNeeded()
      syncOverlayBackdrop()
      syncSystemBarsToPageBackground()
      if screenChanged {
        notifyJsViewportChange()
      }
      return
    }

    viewportSize = nextViewport
    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    if let rt = runtime {
      bake_jsi_update_viewport(rt, Float(nextViewport.width), Float(jsViewportHeight(for: nextViewport.height)), scale)
    }
    let stats = bake_native_doc_commit(doc, Float(nextViewport.width), Float(nextViewport.height))
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
    if sizeChanged || notifySafeAreaChange || screenChanged {
      notifyJsViewportChange()
    }
  }

  func updateContentHeightIfNeeded() {
    guard let doc else { return }
    let h = CGFloat(bake_native_node_content_height(doc))
    guard h > 0 else { return }
    let safeFrame = effectiveSafeFrame()
    if fitsContent {
      if abs(h - measuredContentHeight) > 0.5 {
        measuredContentHeight = h
        invalidateIntrinsicContentSize()
        onContentHeight?(h)
      }
      pageScrollView.isScrollEnabled = false
      let targetW = max(safeFrame.width, viewportSize.width)
      let targetH = max(safeFrame.height, h)
      let targetFrame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
      if pageContentView.frame != targetFrame {
        pageContentView.frame = targetFrame
      }
    } else if !usesPageScrollView {
      if pageContentView.frame != safeFrame {
        pageContentView.frame = safeFrame
      }
    } else {
      let vpH = safeFrame.height > 0 ? safeFrame.height : viewportSize.height
      let vpW = safeFrame.width > 0 ? safeFrame.width : viewportSize.width
      var maxSubW: CGFloat = 0
      for sub in pageContentView.subviews {
        if sub.frame.maxX > maxSubW { maxSubW = sub.frame.maxX }
      }
      let contentW = max(vpW, maxSubW)
      let visVpH = max(1, vpH - pageScrollView.adjustedContentInset.top - pageScrollView.adjustedContentInset.bottom)
      let scrollable = (scrollsPage && h > visVpH + 1.0)
        || contentW > vpW + 1.0
      let scrollLocked = bake_native_doc_root_scroll_locked(doc) != 0
      pageScrollView.isScrollEnabled = scrollable && !scrollLocked
      let targetSize = CGSize(width: max(contentW, 0), height: scrollsPage ? max(visVpH, h) : max(visVpH, 0))
      if abs(pageScrollView.contentSize.height - targetSize.height) > 0.5
        || abs(pageScrollView.contentSize.width - targetSize.width) > 0.5
      {
        pageScrollView.contentSize = targetSize
      }
      let targetFrame = CGRect(
        x: 0,
        y: 0,
        width: max(safeFrame.width, targetSize.width),
        height: max(safeFrame.height, targetSize.height)
      )
      if pageContentView.frame != targetFrame {
        pageContentView.frame = targetFrame
      }
    }
  }

  func jsViewportHeight(for rawHeight: CGFloat) -> CGFloat {
    BakeRootLayoutLogic.jsViewportHeight(
      rawHeight: rawHeight,
      usesPageScrollView: usesPageScrollView,
      adjustedTopInset: pageScrollView.adjustedContentInset.top,
      adjustedBottomInset: pageScrollView.adjustedContentInset.bottom
    )
  }

  func syncPageScrollBottomInset() {
    guard !fitsContent else { return }
    // An adjusting scroll view (under a navigation bar) also adds the home indicator's inset;
    // the page clears that itself (env(safe-area-inset-bottom)), so it is taken back out.
    let targetBottom = BakeRootLayoutLogic.pageScrollBottomInset(
      contentInsetAdjustmentIsNever: pageScrollView.contentInsetAdjustmentBehavior == .never,
      scrollViewSafeAreaBottom: pageScrollView.safeAreaInsets.bottom,
      tabBarBottomInset: tabBarBottomInset
    )
    if abs(pageScrollView.contentInset.bottom - targetBottom) > 0.5 {
      var inset = pageScrollView.contentInset
      inset.bottom = targetBottom
      pageScrollView.contentInset = inset
    }
  }

  func notifyJsViewportChange() {
    guard let rt = runtime, viewportSize.width > 0, viewportSize.height > 0 else { return }
    "resize".withCString { tPtr in
      _ = bake_jsi_dispatch_event(rt, nil, tPtr, 0, nil)
    }
    updateMotionLink()
    schedulePostCommitChromeSync()
  }

  // MARK: - Page Visibility

  func sendVisibility(_ state: String) {
    guard state != lastVisibilitySent else { return }
    lastVisibilitySent = state
    sendHostEventValue("__bakeVisibility", payload: state)
  }

  // MARK: - Environment & Pointer Hover

  /// The host's actual interface style (ignoring our own per-VC `.dark` chrome override so
  /// CSS `prefers-color-scheme` never flips on a light-mode device, and adaptive pages still
  /// observe system dark -> light transitions).
  private func environmentUserInterfaceStyle() -> UIUserInterfaceStyle {
    if let saved = savedSystemChrome, saved.didMutateOverrideUserInterfaceStyle {
      if saved.overrideUserInterfaceStyle != .unspecified {
        return saved.overrideUserInterfaceStyle
      }
      if let parentStyle = saved.viewController?.parent?.traitCollection.userInterfaceStyle,
         parentStyle != .unspecified
      {
        return parentStyle
      }
      if let windowStyle = (window ?? saved.viewController?.viewIfLoaded?.window)?.traitCollection.userInterfaceStyle,
         windowStyle != .unspecified
      {
        return windowStyle
      }
    }
    return traitCollection.userInterfaceStyle
  }

  func registerWindowTraitObserverIfNeeded() {
    guard #available(iOS 17.0, *) else { return }
    guard let win = window ?? savedSystemChrome?.viewController?.viewIfLoaded?.window else { return }
    if observedTraitWindow === win && windowTraitObservation != nil { return }
    unregisterWindowTraitObserver()
    observedTraitWindow = win
    windowTraitObservation = win.registerForTraitChanges(
      [UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]
    ) { [weak self] (_: UIWindow, _) in
      MainActor.assumeIsolated {
        self?.handleEnvironmentColorAppearanceChange()
        self?.handleEnvironmentFontScaleChange()
      }
    }
  }

  func unregisterWindowTraitObserver() {
    if #available(iOS 17.0, *),
       let win = observedTraitWindow,
       let token = windowTraitObservation as? UITraitChangeRegistration
    {
      win.unregisterForTraitChanges(token)
    }
    windowTraitObservation = nil
    observedTraitWindow = nil
  }

  func handleEnvironmentColorAppearanceChange() {
    let newDark: UInt8 = environmentUserInterfaceStyle() == .dark ? 1 : 0
    guard lastEnvDark != newDark else { return }
    invalidateSystemBarCache()
    syncEnvironment()
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      _ = bake_native_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height))
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  private func environmentFontScale() -> Float {
    let effectiveTraits = window?.traitCollection ?? traitCollection
    let bodyPt = UIFont.preferredFont(forTextStyle: .body, compatibleWith: effectiveTraits).pointSize
    return BakeRootLayoutLogic.clampedFontScale(override: fontScaleOverride, bodyPointSize: bodyPt)
  }

  func handleEnvironmentFontScaleChange() {
    let nextScale = environmentFontScale()
    guard abs(lastEnvFontScale - nextScale) > 0.0001 else { return }
    syncEnvironment()
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      _ = bake_native_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height))
      _ = settlePendingLayoutUpdates(doc: doc)
    }
    if let rt = runtime {
      bake_jsi_set_font_scale(rt, nextScale)
      sendHostEventValue("__bakeFontScale", payload: ["fontScale": Double(nextScale)])
    }
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      _ = bake_native_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height))
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  func syncEnvironment() {
    guard let doc else { return }
    let dark: UInt8 = environmentUserInterfaceStyle() == .dark ? 1 : 0
    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    let rtl: UInt8 = effectiveUserInterfaceLayoutDirection == .rightToLeft ? 1 : 0
    let fontScale = environmentFontScale()
    let envChanged = lastEnvDark != dark || lastEnvScale != scale || lastEnvRtl != rtl
    let fontChanged = abs(lastEnvFontScale - fontScale) > 0.0001
    if !envChanged && !fontChanged {
      return
    }
    if envChanged {
      lastEnvDark = dark
      lastEnvScale = scale
      lastEnvRtl = rtl
      Self.cachedLocaleIdentifier.withCString { locPtr in
        bake_native_doc_set_environment(doc, dark, scale, rtl, locPtr, strlen(locPtr))
      }
    }
    if fontChanged {
      lastEnvFontScale = fontScale
      bake_native_doc_set_font_scale(doc, fontScale)
    }
  }

  /// Reports the nearest node with pointer handlers under the hovering pointer as `pointerover`
  /// when it changes (nil: over none, or the pointer left), then a `pointermove` to it, as the
  /// desktop host does for the mouse. A touch's press view is found the same way (`hitTest`).
  func handleHover(_ g: UIHoverGestureRecognizer) {
    guard let rt = runtime else { return }
    let pt = g.location(in: self)
    var over: OpaquePointer?
    if g.state == .began || g.state == .changed,
       let v = BakePointerRecognizer.pointerView(over: hitTest(pt, with: nil), root: self) {
      over = host.findNode(for: v)
    }
    let origin = pageViewportOrigin
    let scroll = pageScrollOffset
    let cx = Double(pt.x - origin.x)
    let cy = Double(pt.y - origin.y)
    let payload: [String: Any] = [
      "pointerId": 1,
      "clientX": cx,
      "clientY": cy,
      "pageX": cx + Double(scroll.x),
      "pageY": cy + Double(scroll.y),
      "buttons": 0,
      "pointerType": "mouse",
      "timeStamp": ProcessInfo.processInfo.systemUptime * 1000.0,
    ]
    let rawExtra = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(rawExtra) }
    var sent = false
    if over != hoverPointerNode {
      hoverPointerNode = over
      "pointerover".withCString { t in _ = bake_jsi_dispatch_event(rt, over, t, 0, rawExtra) }
      sent = true
    }
    if let over {
      "pointermove".withCString { t in _ = bake_jsi_dispatch_event(rt, over, t, 0, rawExtra) }
      sent = true
    }
    if sent {
      updateMotionLink()
      schedulePostCommitChromeSync()
    }
  }

  public func setSafeAreaInsets(_ insets: UIEdgeInsets) {
    hasExplicitSafeAreaInsets = true
    guard let doc else { return }
    lastReportedCssSafeInsets = insets
    bake_native_doc_set_root_insets(doc, Float(insets.top), Float(insets.right), Float(insets.bottom), Float(insets.left))
    if viewportSize.width > 0 && viewportSize.height > 0 {
      _ = bake_native_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height))
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  public func trimMemory() {
    if let doc { _ = bake_native_doc_drain_release_queue(doc) }
  }

  #if DEBUG
  public func scrollContainerForTest(testId: String?, x: CGFloat, y: CGFloat) -> CGPoint? {
    let target: UIScrollView?
    if let id = testId, !id.isEmpty, id != "root" {
      target = transitionSource(id: id) as? UIScrollView
    } else {
      target = usesPageScrollView ? pageScrollView : nil
    }
    guard let sv = target else { return nil }
    if let list = sv as? BakeCollectionList {
      host.clearPendingListScrollTo(for: list)
      list.layoutIfNeeded()
      let applied = list.scrollToProgrammatic(CGPoint(x: x, y: y), animated: false)
      list.layoutIfNeeded()
      if let doc {
        var stats = bake_commit_stats()
        bake_native_doc_commit_current(doc, &stats)
        _ = settlePendingLayoutUpdates(doc: doc)
        list.layoutIfNeeded()
        host.applyEffects(doc: doc)
        host.refreshBackdropBlurs(in: self)
      }
      return applied
    }
    let maxX = max(0, sv.contentSize.width - sv.bounds.width + sv.adjustedContentInset.left + sv.adjustedContentInset.right)
    let maxY = max(0, sv.contentSize.height - sv.bounds.height + sv.adjustedContentInset.top + sv.adjustedContentInset.bottom)
    let cx = min(max(0, x), maxX)
    let cy = min(max(0, y), maxY)
    sv.setContentOffset(CGPoint(x: cx - sv.adjustedContentInset.left, y: cy - sv.adjustedContentInset.top), animated: false)
    if let doc {
      if sv === pageScrollView, let rootNode = bake_native_doc_root(doc) {
        bake_native_doc_set_scroll_offset(doc, rootNode, Float(cx), Float(cy))
      }
      var stats = bake_commit_stats()
      bake_native_doc_commit_current(doc, &stats)
      _ = settlePendingLayoutUpdates(doc: doc)
      host.applyEffects(doc: doc)
      host.refreshBackdropBlurs(in: self)
    }
    return CGPoint(x: cx, y: cy)
  }

  /// The accessibility tree the core gives assistive technology, as JSON (`bake_native_doc_a11y_json`:
  /// `{"root": {role, name, description, states, children, ...}}`).
  public func e2eA11yJSON() -> String? {
    guard let doc, let cPtr = bake_native_doc_a11y_json(doc) else { return nil }
    defer { bake_core_string_free(cPtr) }
    return String(cString: cPtr)
  }

  /// Reads a live UIKit view's real window coordinates, clipping-ancestor intersection,
  /// visibility (`isHidden`, `alpha`), window attachment, and presented-window status.
  func e2eViewSnapshot(for view: UIView) -> BakeLayoutDumpViewSnapshot {
    let resolvedFam = (view as? BakeText)?.resolvedFontFamily
    guard let viewWindow = view.window else {
      return BakeLayoutDumpLogic.computeViewVisibility(
        inWindow: false,
        viewFrameInWindow: .zero,
        viewIsHidden: view.isHidden,
        viewAlpha: view.alpha,
        windowBounds: nil,
        ancestors: [],
        documentOriginInWindow: .zero,
        inPresentedWindow: false,
        resolvedFontFamily: resolvedFam
      )
    }

    let frameInWindow = view.convert(view.bounds, to: viewWindow)
    var ancestors: [BakeLayoutDumpAncestorClip] = []
    var cur = view.superview
    while let anc = cur, anc !== viewWindow {
      let isPageScroll = (anc === pageScrollView || anc === self) && usesPageScrollView
      ancestors.append(
        BakeLayoutDumpAncestorClip(
          frameInWindow: anc.convert(anc.bounds, to: viewWindow),
          clipsToBounds: anc.clipsToBounds,
          isHidden: anc.isHidden,
          alpha: anc.alpha,
          isPageScrollContainer: isPageScroll
        )
      )
      cur = anc.superview
    }

    let inPresentedWindow: Bool = {
      if let rootWin = self.window, viewWindow !== rootWin { return true }
      if let modalVC = presentedModalVC, view.isDescendant(of: modalVC.view) { return true }
      if let sheetVC = presentedSheetVC, view.isDescendant(of: sheetVC.view) { return true }
      return false
    }()

    let docOriginInWindow: CGPoint
    if view.isDescendant(of: pageContentView), viewWindow === self.window {
      docOriginInWindow = pageContentView.convert(.zero, to: viewWindow)
    } else if inPresentedWindow {
      docOriginInWindow = .zero
    } else if viewWindow === self.window {
      let viewportRect = effectiveSafeFrame()
      let vpOrigin = convert(viewportRect.origin, to: viewWindow)
      let scrollOffset: CGPoint = usesPageScrollView
        ? CGPoint(
            x: pageScrollView.contentOffset.x + pageScrollView.adjustedContentInset.left,
            y: pageScrollView.contentOffset.y + pageScrollView.adjustedContentInset.top
          )
        : .zero
      docOriginInWindow = CGPoint(x: vpOrigin.x - scrollOffset.x, y: vpOrigin.y - scrollOffset.y)
    } else {
      docOriginInWindow = .zero
    }

    return BakeLayoutDumpLogic.computeViewVisibility(
      inWindow: true,
      viewFrameInWindow: frameInWindow,
      viewIsHidden: view.isHidden,
      viewAlpha: view.alpha,
      windowBounds: viewWindow.bounds,
      ancestors: ancestors,
      documentOriginInWindow: docOriginInWindow,
      inPresentedWindow: inPresentedWindow,
      resolvedFontFamily: resolvedFam
    )
  }

  public func e2eLayoutDump() -> [String: Any]? {
    guard let doc, let cPtr = bake_native_doc_layout_dump_json(doc) else { return nil }
    defer { bake_core_string_free(cPtr) }
    let jsonStr = String(cString: cPtr)
    let defaultFam = BakeFontRegistry.defaultFamily ?? UIFont.systemFont(ofSize: 16).familyName
    return BakeLayoutDumpLogic.enrichLayoutDump(
      jsonString: jsonStr,
      defaultFontFamily: defaultFam,
      displayScale: traitCollection.displayScale,
      // Use the exact value installed on this document by syncEnvironment().
      fontScale: lastEnvFontScale,
      contentSizeCategory: traitCollection.preferredContentSizeCategory.rawValue,
      resolveNodeFontFamily: { nodePtrVal in
        guard let rawView = bake_native_doc_node_view(doc, nodePtrVal) else { return nil }
        let v = bakeMountedView(rawView)
        return (v as? BakeText)?.resolvedFontFamily
      },
      resolveNodeViewSnapshot: { nodePtrVal in
        guard let rawView = bake_native_doc_node_view(doc, nodePtrVal) else { return nil }
        let v = bakeMountedView(rawView)
        return self.e2eViewSnapshot(for: v)
      }
    )
  }
  #endif
}
#endif
