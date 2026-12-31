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

  /// The app's `viewportFit`, for a root whose host said nothing itself.
  func applyViewportFit(_ manifest: Data?) {
    guard let covers = BakeViewportFit.ignoresSafeArea(
      manifest: manifest, isAppRoot: isAppRoot, setByHost: hasExplicitIgnoresSafeArea
    ) else { return }
    ignoresSafeArea = covers
    hasExplicitIgnoresSafeArea = false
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

  /// The `env()` insets the document should have: the host's own (`setSafeAreaInsets`) stay as set.
  func targetCssSafeInsets() -> UIEdgeInsets {
    fitsContent || hasExplicitSafeAreaInsets ? lastReportedCssSafeInsets : cssSafeInsets()
  }

  /// Gives the document its `env()` insets. Only for a commit: a bar that is still moving must
  /// not reach the page through whatever JS commits next.
  func syncEffectiveCssSafeInsets() {
    guard let doc else { return }
    let target = targetCssSafeInsets()
    guard !edgeInsetsEqual(target, lastReportedCssSafeInsets) else { return }
    lastReportedCssSafeInsets = target
    doc.use { core in bake_native_doc_set_root_insets(core, Float(target.top), Float(target.right), Float(target.bottom), Float(target.left)) }
  }

  func viewportInputs(rootSize: CGSize, layoutInsets: UIEdgeInsets, viewport: CGSize) -> BakeViewportInputs {
    BakeViewportInputs(
      rootSize: rootSize,
      viewport: viewport,
      layoutInsets: layoutInsets.bakeRootInsets,
      cssInsets: targetCssSafeInsets().bakeRootInsets,
      tabBarInset: tabBarBottomInset,
      adjustsForBar: pageScrollView.contentInsetAdjustmentBehavior != .never,
      hostsHeader: isHostingExternalHeader,
      ignoresSafeArea: ignoresSafeArea,
      fitsContent: fitsContent
    )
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
    let cssChanged = !edgeInsetsEqual(targetCssSafeInsets(), lastReportedCssSafeInsets)
    let nextInsets = effectiveLayoutSafeInsets()
    let layoutInsetsChanged = !edgeInsetsEqual(nextInsets, appliedLayoutSafeInsets)
    if layoutInsetsChanged {
      appliedLayoutSafeInsets = nextInsets
      let safeFrame = effectiveSafeFrame(insets: nextInsets)
      applyPageContainerFrames(safeFrame: safeFrame)
      setNeedsLayout()
    }
    if layoutInsetsChanged || cssChanged {
      commitViewportIfNeeded()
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

  /// Lays the document out again when the viewport or the safe area changed. Call it freely:
  /// `BakeViewportCommitGate` alone decides whether, and when, that commits. `scrollSettled` says
  /// the page's scroll just ended, which UIKit's own flags may not show yet inside the callback.
  func commitViewportIfNeeded(scrollSettled: Bool = false, notifySafeAreaChange: Bool = true) {
    // A view of the app can force a layout from its setter, and the core still holds the document then.
    if host.applyingPatch {
      let earlier = viewportCommitAfterPatch
      viewportCommitAfterPatch = (
        scrollSettled: scrollSettled || earlier?.scrollSettled == true,
        notifySafeAreaChange: notifySafeAreaChange || earlier?.notifySafeAreaChange == true
      )
      host.enqueueCommand { [weak self] in
        guard let self, let wanted = self.viewportCommitAfterPatch else { return }
        self.viewportCommitAfterPatch = nil
        self.commitViewportIfNeeded(
          scrollSettled: wanted.scrollSettled, notifySafeAreaChange: wanted.notifySafeAreaChange
        )
      }
      return
    }
    let layoutInsets = effectiveLayoutSafeInsets()
    let safeFrame = effectiveSafeFrame(insets: layoutInsets)
    guard safeFrame.width > 0, let doc else { return }
    if window != nil && pendingDeferredHermes {
      scheduleHermesAfterFirstFrame()
    }

    let effectiveHeight = BakeRootLayoutLogic.effectiveViewportHeight(
      safeFrameHeight: safeFrame.height,
      fitsContent: fitsContent,
      screenHeight: UIScreen.main.bounds.height,
      hasPinnedTabBarInRoot: pinnedTabBar != nil && tabBarHostView == nil,
      tabBarBottomInset: tabBarBottomInset,
      usesPageScrollView: usesPageScrollView,
      adjustedTopInset: pageScrollView.adjustedContentInset.top
    )
    guard effectiveHeight > 0 else { return }

    let nextViewport = CGSize(width: safeFrame.width, height: effectiveHeight)
    let decision = viewportCommitGate.decide(
      viewportInputs(rootSize: bounds.size, layoutInsets: layoutInsets, viewport: nextViewport),
      reportedCssInsets: lastReportedCssSafeInsets.bakeRootInsets,
      scrollInProgress: usesPageScrollView && !scrollSettled && pageScrollView.isUserScrolling
    )
    guard case let .commit(sizeChanged, safeAreaChanged) = decision else {
      layoutPinnedTabBarIfNeeded()
      syncOverlayBackdrop()
      syncSystemBarsToPageBackground()
      return
    }

    syncEffectiveCssSafeInsets()
    viewportSize = nextViewport
    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    if let rt = runtime {
      rt.use { js in bake_jsi_update_viewport(js, Float(nextViewport.width), Float(nextViewport.height), scale) }
    }
    let stats = doc.use { core in bake_native_doc_commit(core, Float(nextViewport.width), Float(nextViewport.height)) }
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
    let notifiesSafeArea = safeAreaChanged && notifySafeAreaChange
    if sizeChanged || notifiesSafeArea {
      notifyJsViewportChange()
    }
    if notifiesSafeArea {
      sendEvent("safeArea")
    }
  }

  func updateContentHeightIfNeeded() {
    guard let doc else { return }
    let h = CGFloat(doc.use { core in bake_native_node_content_height(core) })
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
      let scrollLocked = doc.use({ core in bake_native_doc_root_scroll_locked(core) }) != 0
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

  func syncPageScrollBottomInset() {
    guard !fitsContent else { return }
    Self.syncBottomInset(of: pageScrollView, tabBar: tabBarBottomInset)
  }

  /// Makes room for the part of a bar that covers the bottom of a page.
  static func syncBottomInset(of scrollView: UIScrollView, tabBar: CGFloat) {
    // An adjusting scroll view (under a navigation bar) also adds the home indicator's inset;
    // the page clears that itself (env(safe-area-inset-bottom)), so it is taken back out.
    let targetBottom = BakeRootLayoutLogic.pageScrollBottomInset(
      contentInsetAdjustmentIsNever: scrollView.contentInsetAdjustmentBehavior == .never,
      scrollViewSafeAreaBottom: scrollView.safeAreaInsets.bottom,
      tabBarBottomInset: tabBar
    )
    if abs(scrollView.contentInset.bottom - targetBottom) > 0.5 {
      var inset = scrollView.contentInset
      inset.bottom = targetBottom
      scrollView.contentInset = inset
    }
  }

  func notifyJsViewportChange() {
    guard let rt = runtime, viewportSize.width > 0, viewportSize.height > 0 else { return }
    "resize".withCString { tPtr in
      _ = rt.use { js in bake_jsi_dispatch_event(js, nil, tPtr, 0, nil) }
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

  /// The host's actual interface style: the one it gave this view, else what stands around it
  /// (`bakeStyleAround`). Our own dark style is neither, so a dark page never flips its own
  /// `prefers-color-scheme` and still sees the system switch.
  func environmentUserInterfaceStyle() -> UIUserInterfaceStyle {
    var own = overrideUserInterfaceStyle
    if let before = styleBeforeDarkPage, own == .dark { own = before }
    if own != .unspecified { return own }
    if let around = bakeStyleAround(self) { return around }
    // In no window: this view's traits, unless they are ours.
    if styleBeforeDarkPage != nil, let lastEnvDark { return lastEnvDark == 1 ? .dark : .light }
    return traitCollection.userInterfaceStyle
  }

  /// A dark page makes this view dark, so its own traits say nothing of the style around it. The window tells of
  /// a system switch, and the view above of a style that a controller or a view around the page gets.
  func watchStyleAround() {
    guard #available(iOS 17.0, *) else { return }
    if let window = window ?? savedSystemChrome?.viewController?.viewIfLoaded?.window {
      windowWatch.watch(window, [UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self]) {
        [weak self] in
        self?.handleEnvironmentColorAppearanceChange()
        self?.handleEnvironmentFontScaleChange()
      }
    }
    if let superview {
      aboveWatch.watch(superview, [UITraitUserInterfaceStyle.self]) { [weak self] in
        self?.handleEnvironmentColorAppearanceChange()
      }
    }
  }

  /// This view is at another place, or back in a window, and UIKit told it nothing of the style there. A dark page
  /// watches the view above it from now on, also when nothing else makes the bars sync.
  func askStyleAroundAgain() {
    guard doc != nil else { return }
    if styleBeforeDarkPage != nil { watchStyleAround() }
    handleEnvironmentColorAppearanceChange()
  }

  func stopWatchingStyleAround() {
    windowWatch.stop()
    aboveWatch.stop()
  }

  func handleEnvironmentColorAppearanceChange() {
    let newDark: UInt8 = environmentUserInterfaceStyle() == .dark ? 1 : 0
    guard lastEnvDark != newDark else { return }
    invalidateSystemBarCache()
    syncEnvironment()
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      _ = doc.use { core in bake_native_doc_commit(core, Float(viewportSize.width), Float(viewportSize.height)) }
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
    // The host's bar resolves its colors with its own traits, which UIKit may not have updated yet.
    readHostBarAgain()
    schedulePostCommitChromeSync()
  }

  func handleReduceMotionChange() {
    let before = lastEnvMedia
    syncEnvironment()
    guard lastEnvMedia != before, let doc, viewportSize.width > 0 && viewportSize.height > 0 else { return }
    _ = doc.use { core in bake_native_doc_commit(core, Float(viewportSize.width), Float(viewportSize.height)) }
    _ = settlePendingLayoutUpdates(doc: doc)
    syncPostCommitChrome()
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
      _ = doc.use { core in bake_native_doc_commit(core, Float(viewportSize.width), Float(viewportSize.height)) }
      _ = settlePendingLayoutUpdates(doc: doc)
    }
    if let rt = runtime {
      rt.use { js in bake_jsi_set_font_scale(js, nextScale) }
      sendHostEventValue("__bakeFontScale", payload: ["fontScale": Double(nextScale)])
    }
    if let doc, viewportSize.width > 0 && viewportSize.height > 0 {
      _ = doc.use { core in bake_native_doc_commit(core, Float(viewportSize.width), Float(viewportSize.height)) }
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  func syncEnvironment() {
    guard let doc else { return }
    let dark: UInt8 = environmentUserInterfaceStyle() == .dark ? 1 : 0
    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    let rtl: UInt8 = locale.isRightToLeft ? 1 : 0
    let fontScale = environmentFontScale()
    let media = BakeRootLayoutLogic.deviceMedia(reducedMotion: UIAccessibility.isReduceMotionEnabled)
    if lastEnvMedia != media {
      lastEnvMedia = media
      doc.use { core in bake_native_doc_set_device_media(core, media) }
    }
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
        doc.use { core in bake_native_doc_set_environment(core, dark, scale, rtl, locPtr, strlen(locPtr)) }
      }
      environmentCalls += 1
    }
    if fontChanged {
      lastEnvFontScale = fontScale
      doc.use { core in bake_native_doc_set_font_scale(core, fontScale) }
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
    let coordPt = window != nil ? g.location(in: window) : pt
    let coords = BakeRootLayoutLogic.resolvePointerCoords(
      pointInCoordView: coordPt,
      hasWindow: window != nil,
      pageViewportOrigin: pageViewportOrigin,
      scrollOffset: pageScrollOffset
    )
    let payload: [String: Any] = [
      "pointerId": 1,
      "clientX": Double(coords.client.x),
      "clientY": Double(coords.client.y),
      "pageX": Double(coords.page.x),
      "pageY": Double(coords.page.y),
      "buttons": 0,
      "pointerType": "mouse",
      "timeStamp": ProcessInfo.processInfo.systemUptime * 1000.0,
    ]
    let rawExtra = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(rawExtra) }
    var sent = false
    if over != hoverPointerNode {
      hoverPointerNode = over
      "pointerover".withCString { t in _ = rt.use { js in bake_jsi_dispatch_event(js, over, t, 0, rawExtra) } }
      sent = true
    }
    if let over {
      "pointermove".withCString { t in _ = rt.use { js in bake_jsi_dispatch_event(js, over, t, 0, rawExtra) } }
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
    doc.use { core in bake_native_doc_set_root_insets(core, Float(insets.top), Float(insets.right), Float(insets.bottom), Float(insets.left)) }
    if viewportSize.width > 0 && viewportSize.height > 0 {
      _ = doc.use { core in bake_native_doc_commit(core, Float(viewportSize.width), Float(viewportSize.height)) }
      _ = settlePendingLayoutUpdates(doc: doc)
      syncPostCommitChrome()
    }
  }

  /// Frees the memory of removed views soon. The root does it by itself when the system warns the app.
  public func trimMemory() { BakeMemoryTrim.shared.want(self, onlyWhileHidden: false) }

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
        doc.use { core in bake_native_doc_commit_current(core, &stats) }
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
      if sv === pageScrollView, let rootNode = doc.use({ core in bake_native_doc_root(core) }) {
        doc.use { core in bake_native_doc_set_scroll_offset(core, rootNode, Float(cx), Float(cy)) }
      }
      var stats = bake_commit_stats()
      doc.use { core in bake_native_doc_commit_current(core, &stats) }
      _ = settlePendingLayoutUpdates(doc: doc)
      host.applyEffects(doc: doc)
      host.refreshBackdropBlurs(in: self)
    }
    return CGPoint(x: cx, y: cy)
  }

  /// The accessibility tree the core gives assistive technology, as JSON (`bake_native_doc_a11y_json`:
  /// `{"root": {role, name, description, states, children, ...}}`).
  public func e2eA11yJSON() -> String? {
    guard let doc, let cPtr = doc.use({ core in bake_native_doc_a11y_json(core) }) else { return nil }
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
          clipInWindow: anc.convert(anc.bounds.inset(by: bakeClipInsets(of: anc)), to: viewWindow),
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
    guard let doc, let cPtr = doc.use({ core in bake_native_doc_layout_dump_json(core) }) else { return nil }
    defer { bake_core_string_free(cPtr) }
    let coreJson = String(cString: cPtr)
    #if BAKE_DRAWN_LINES
    let label = { (nodePtrVal: UInt) -> BakeText? in
      guard let rawView = doc.use({ core in bake_native_doc_node_view(core, nodePtrVal) }) else { return nil }
      return bakeMountedView(rawView) as? BakeText
    }
    let jsonStr = BakeLayoutDumpLogic.addDrawnLines(
      jsonString: coreJson,
      fromCore: { label($0)?.drawsCoreLines == true },
      resolve: { label($0)?.drawnLines }
    )
    #else
    let jsonStr = coreJson
    #endif
    let defaultFam = BakeFontRegistry.defaultFamily ?? UIFont.systemFont(ofSize: 16).familyName
    return BakeLayoutDumpLogic.enrichLayoutDump(
      jsonString: jsonStr,
      defaultFontFamily: defaultFam,
      displayScale: traitCollection.displayScale,
      // Use the exact value installed on this document by syncEnvironment().
      fontScale: lastEnvFontScale,
      contentSizeCategory: traitCollection.preferredContentSizeCategory.rawValue,
      resolveNodeFontFamily: { nodePtrVal in
        guard let rawView = doc.use({ core in bake_native_doc_node_view(core, nodePtrVal) }) else { return nil }
        let v = bakeMountedView(rawView)
        return (v as? BakeText)?.resolvedFontFamily
      },
      resolveNodeViewSnapshot: { nodePtrVal in
        guard let rawView = doc.use({ core in bake_native_doc_node_view(core, nodePtrVal) }) else { return nil }
        let v = bakeMountedView(rawView)
        return self.e2eViewSnapshot(for: v)
      }
    )
  }
  #endif
}
#endif
