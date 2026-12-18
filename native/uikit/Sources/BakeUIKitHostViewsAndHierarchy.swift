#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeUIKitHost {
  func createView(kind: UInt32) -> UIView {
    viewsCreated += 1
    switch kind {
    case BAKE_VIEW_KIND_TEXT: return BakeText()
    case BAKE_VIEW_KIND_SCROLL: return BakeScrollView()
    case BAKE_VIEW_KIND_LIST:
      let list = BakeCollectionList()
      trackedLists.add(list)
      list.onSlotLayout = { [weak self] slot, row, origin in
        guard let node = self?.findNode(for: slot) else { return }
        if row < 0 {
          bake_node_set_list_slot_layout(node, -1, 0, 0)
        } else {
          bake_node_set_list_slot_layout(node, Int32(clamping: row), Float(origin.x), Float(origin.y))
        }
      }
      list.onContentSize = { [weak self] list, size in
        guard let node = self?.findNode(for: list) else { return }
        bake_node_set_list_content_size(node, Float(size.width), Float(size.height))
      }
      list.onScrollOffset = { [weak self] list, offset in
        guard let node = self?.findNode(for: list) else { return }
        bake_node_set_scroll_offset(node, Float(offset.x), Float(offset.y))
      }
      return list
    case BAKE_VIEW_KIND_IMAGE:
      let iv = BakeImageView()
      iv.bundleDirectory = bundleDirectory
      iv.onNaturalSize = { [weak self, weak iv] w, h in
        guard let self, let iv else { return }
        self.reportIntrinsicSize(for: iv, width: w, height: h)
      }
      trackedBundleViews.add(iv)
      return iv
    case BAKE_VIEW_KIND_SVG: return BakeSvgView()
    case BAKE_VIEW_KIND_INPUT:
      let tf = BakeTextInput()
      bindTextEditing(tf.textEditing, for: tf) { [weak tf] in tf?.text ?? "" }
      tf.setHandlers(
        onChange: { [weak self, weak tf] text in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "change", 0, text)
        },
        onFocus: { [weak self, weak tf] in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "focus", 0, nil)
        },
        onBlur: { [weak self, weak tf] in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "blur", 0, nil)
        },
        onSubmit: { [weak self, weak tf] text in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "submit", 0, text)
        }
      )
      return tf
    case BAKE_VIEW_KIND_TEXTAREA:
      let ta = BakeTextArea()
      bindTextEditing(ta.textEditing, for: ta) { [weak ta] in ta?.text ?? "" }
      ta.setHandlers(
        onChange: { [weak self, weak ta] text in
          guard let self, let ta, let node = self.findNode(for: ta) else { return }
          self.onDispatchEvent?(node, "change", 0, text)
        },
        onFocus: { [weak self, weak ta] in
          guard let self, let ta, let node = self.findNode(for: ta) else { return }
          self.onDispatchEvent?(node, "focus", 0, nil)
        },
        onBlur: { [weak self, weak ta] in
          guard let self, let ta, let node = self.findNode(for: ta) else { return }
          self.onDispatchEvent?(node, "blur", 0, nil)
        }
      )
      return ta
    case BAKE_VIEW_KIND_CONTROL: return BakeControlContainer()
    case BAKE_VIEW_KIND_HEADER:
      headerViewCount += 1
      return BakeHeaderView()
    case BAKE_VIEW_KIND_TABBAR:
      tabBarViewCount += 1
      return BakeTabBarView()
    case BAKE_VIEW_KIND_MODAL: return BakeModalView()
    case BAKE_VIEW_KIND_VIDEO:
      let vv = BakeVideoView()
      vv.bundleDirectory = bundleDirectory
      vv.onNaturalSize = { [weak self, weak vv] w, h in
        guard let self, let vv else { return }
        self.reportIntrinsicSize(for: vv, width: w, height: h)
      }
      vv.onMediaEvent = { [weak self, weak vv] eventType, payload in
        guard let self, let vv, let node = self.findNode(for: vv) else { return }
        self.onDispatchEvent?(node, eventType, 0, payload)
      }
      trackedBundleViews.add(vv)
      return vv
    default: return BakeView()
    }
  }

  func createCustomView(kind: UInt32, customTypeId: UInt32) -> UIView {
    if let custom = BakeNativeCustomViewRegistry.shared.create(typeId: customTypeId) {
      if let cv = custom as? BakeNativeCustomView {
        cv.onCustomEvent = { [weak self, weak custom] event, json in
          guard let self, let custom else { return }
          self.dispatchCustomEvent(from: custom, event: event, json: json)
        }
      }
      if let measuring = custom as? BakeNativeCustomViewMeasuring {
        measuring.onIntrinsicSize = { [weak self, weak custom] w, h in
          guard let self, let custom else { return }
          self.reportIntrinsicSize(for: custom, width: w, height: h)
        }
      }
      custom.isMultipleTouchEnabled = true
      viewsCreated += 1
      return custom
    }
    if customTypeId == BakeCameraView.customTypeId
      || customTypeId == BakeNativeCustomViewRegistry.typeId(for: "CameraView")
    {
      viewsCreated += 1
      let cam = BakeCameraView()
      cam.isMultipleTouchEnabled = true
      cam.onCustomEvent = { [weak self, weak cam] event, json in
        guard let self, let cam else { return }
        self.dispatchCustomEvent(from: cam, event: event, json: json)
      }
      return cam
    }
    if customTypeId == BakeWebView.customTypeId
      || customTypeId == BakeNativeCustomViewRegistry.typeId(for: "WebView")
    {
      viewsCreated += 1
      let wv = BakeWebView()
      wv.isMultipleTouchEnabled = true
      wv.onCustomEvent = { [weak self, weak wv] event, json in
        guard let self, let wv else { return }
        self.dispatchCustomEvent(from: wv, event: event, json: json)
      }
      return wv
    }
    if customTypeId == BAKE_CUSTOM_TYPE_SWIFTUI {
      viewsCreated += 1
      let sui = BakeSwiftUIHostView()
      sui.isMultipleTouchEnabled = true
      sui.onSwiftUIEvent = { [weak self, weak sui] targetId, _, envelope in
        guard let self, let sui, let node = self.findNode(for: sui) else { return }
        self.onDispatchEvent?(node, "swiftui", Double(targetId), envelope)
      }
      sui.onIntrinsicSize = { [weak self, weak sui] w, h in
        guard let self, let sui else { return }
        self.reportIntrinsicSize(for: sui, width: w, height: h)
      }
      sui.onPortalWidthRequest = { [weak self] portalView, width in
        self?.requestPortalWidth(for: portalView, width: width)
      }
      sui.onHostIdRegistered = { [weak self, weak sui] hostId in
        guard let self, let sui else { return }
        self.registerSwiftUIHost(sui, id: hostId)
      }
      return sui
    }
    if customTypeId == BAKE_CUSTOM_TYPE_CANVAS {
      viewsCreated += 1
      let img = UIImageView()
      img.isMultipleTouchEnabled = true
      return img
    }
    if customTypeId == BAKE_CUSTOM_TYPE_CHART {
      viewsCreated += 1
      return BakeChartView()
    }
    if customTypeId == BAKE_CUSTOM_TYPE_VIDEO {
      return createView(kind: BAKE_VIEW_KIND_VIDEO)
    }
    if customTypeId == BAKE_CUSTOM_TYPE_SVG {
      return createView(kind: BAKE_VIEW_KIND_SVG)
    }
    return createView(kind: kind)
  }

  func findNode(for view: UIView) -> OpaquePointer? {
    let key = ObjectIdentifier(view)
    if let cached = viewToNode[key] {
      return cached
    }
    guard let doc = docPtr, let root = bake_doc_root(doc) else { return nil }
    let targetPtr = Unmanaged.passUnretained(view).toOpaque()
    var stack: [OpaquePointer] = [root]
    while let node = stack.popLast() {
      if bake_node_view(node) == targetPtr {
        viewToNode[key] = node
        return node
      }
      var child = bake_node_first_child(node)
      while let c = child {
        stack.append(c)
        child = bake_node_next_sibling(c)
      }
    }
    return nil
  }

  private func reportIntrinsicSize(for view: UIView, width: CGFloat, height: CGFloat) {
    guard width.isFinite, height.isFinite, width > 0, height > 0 else { return }
    pendingIntrinsicSizes[ObjectIdentifier(view)] = (WeakViewBox(view), CGSize(width: width, height: height))
    onRequestCommit?()
  }

  private func requestPortalWidth(for view: UIView, width: CGFloat) {
    guard width.isFinite, width > 0, width < 10_000, Self.widthStyleKey != nil else { return }
    pendingPortalWidths[ObjectIdentifier(view)] = (WeakViewBox(view), width)
    onRequestCommit?()
  }

  var hasSafeAreaSwiftUIScene: Bool {
    swiftUiHostsById.values.contains { entry in
      guard let host = entry.host, host.wantsSafeAreaRegions, host.superview != nil else { return false }
      if let root = rootView, !host.isDescendant(of: root) { return false }
      var cur: UIView? = host
      while let v = cur {
        if v.isHidden { return false }
        if v === rootView { break }
        cur = v.superview
      }
      return true
    }
  }

  private func registerSwiftUIHost(_ sui: BakeSwiftUIHostView, id hostId: Int) {
    let key = ObjectIdentifier(sui)
    if let oldId = swiftUiHostIdByView[key], oldId != hostId, swiftUiHostsById[oldId]?.host === sui {
      swiftUiHostsById.removeValue(forKey: oldId)
    }
    swiftUiHostIdByView[key] = hostId
    swiftUiHostsById[hostId] = WeakSwiftUIHost(sui)
    if let pending = pendingPortalsByHostId.removeValue(forKey: hostId) {
      for entry in pending {
        guard let view = entry.box.view else { continue }
        portalHosts[ObjectIdentifier(view)] = WeakSwiftUIHost(sui)
        sui.insertPortalChild(view, portalId: entry.id)
      }
    }
  }

  func registerPortalView(_ view: UIView, hostId: Int, portalId: Int) {
    if view.superview != nil && !(view.superview is SUIPortalSlotView) {
      view.removeFromSuperview()
    }
    let key = ObjectIdentifier(view)
    portalMetaByView[key] = (hostId, portalId)
    if let sui = swiftUiHostsById[hostId]?.host {
      portalHosts[key] = WeakSwiftUIHost(sui)
      sui.insertPortalChild(view, portalId: portalId)
    } else {
      var list = pendingPortalsByHostId[hostId] ?? []
      list.removeAll { $0.box.view == nil || $0.box.view === view }
      list.append((portalId, WeakViewBox(view)))
      pendingPortalsByHostId[hostId] = list
    }
  }

  /// Applies queued intrinsic-size and portal-width updates onto their Rust nodes.
  /// Called synchronously after `bake_doc_commit` returns (outside Rust's mutable borrow) so
  /// SwiftUI hosts and `<BakeView>` portals settle on frame 1 without an async layout jump.
  func flushPendingLayoutUpdates() -> Bool {
    guard !pendingIntrinsicSizes.isEmpty || !pendingPortalWidths.isEmpty else { return false }
    let intrinsics = pendingIntrinsicSizes
    let widths = pendingPortalWidths
    pendingIntrinsicSizes.removeAll()
    pendingPortalWidths.removeAll()
    var applied = false
    for (_, entry) in intrinsics {
      guard let view = entry.box.view, let node = findNode(for: view) else { continue }
      bake_node_set_intrinsic_size(node, Float(entry.size.width), Float(entry.size.height))
      applied = true
    }
    if let key = Self.widthStyleKey {
      for (_, entry) in widths {
        guard let view = entry.box.view, let node = findNode(for: view) else { continue }
        bake_node_set_style(node, key, Double(entry.width), UInt8(BAKE_UNIT_POINT))
        applied = true
      }
    }
    return applied
  }

  func clearPendingListScrollTo(for list: BakeCollectionList) {
    pendingListScrollTos.removeValue(forKey: ObjectIdentifier(list))
  }

  /// Applies queued `<List>` configs, slot measurements, deferred slot unregisters, and
  /// `data-bake-list-prepend` / `data-bake-scroll-index` commands synchronously AFTER
  /// `bake_doc_commit` returns (outside Rust's `&mut Doc` borrow).
  @discardableResult
  func flushPendingListUpdates() -> Bool {
    var didWork = false

    if !pendingSlotUnregisters.isEmpty {
      let unregisters = pendingSlotUnregisters
      pendingSlotUnregisters.removeAll()
      for entry in unregisters {
        if let slot = entry.slotBox.view, let slotNode = findNode(for: slot) {
          bake_node_set_list_slot_layout(slotNode, -1, 0, 0)
        }
        if let unboundIdx = entry.unboundSlotIndex, let list = entry.listBox.list {
          list.dispatchDeferredUnbind(slotIndex: unboundIdx)
        }
      }
      didWork = true
    }

    if !pendingSlotMeasurements.isEmpty {
      let measurements = pendingSlotMeasurements
      pendingSlotMeasurements.removeAll()
      for (_, entry) in measurements {
        guard let list = entry.listBox.list, let slot = entry.slotBox.view else { continue }
        list.onSlotMeasuredExtent(slot, size: entry.size)
      }
      didWork = true
    }

    let liveLists = trackedLists.allObjects
    for list in liveLists where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }

    var pendingScrollCommands: [(list: BakeCollectionList, index: Int, animated: Bool)] = []
    for list in liveLists {
      guard let node = findNode(for: list) else { continue }
      var prependSeq: UInt32 = 0
      var prependDelta: UInt32 = 0
      var scrollSeq: UInt32 = 0
      var scrollIndex: UInt32 = 0
      var scrollAnimated: UInt8 = 0
      bake_apple_node_list_commands(
        node,
        &prependSeq,
        &prependDelta,
        &scrollSeq,
        &scrollIndex,
        &scrollAnimated
      )
      if prependSeq > 0 && prependDelta > 0 && prependSeq != list.lastPrependSeq {
        list.lastPrependSeq = prependSeq
        list.applyPrepend(delta: Int(prependDelta))
        didWork = true
      }
      if scrollSeq > 0 && scrollSeq != list.lastScrollIndexSeq {
        list.lastScrollIndexSeq = scrollSeq
        pendingScrollCommands.append((list, Int(scrollIndex), scrollAnimated != 0))
      }
    }

    if !pendingListConfigs.isEmpty {
      let configs = pendingListConfigs
      pendingListConfigs.removeAll()
      for (_, entry) in configs {
        guard let list = entry.box.list else { continue }
        let flagsRaw: UInt32 = if let node = findNode(for: list) {
          bake_node_list_flags(node)
        } else {
          0
        }
        list.setListConfig(
          itemCount: entry.itemCount,
          itemHeight: entry.itemHeight,
          horizontal: entry.horizontal,
          flags: BakeListFlags(rawValue: flagsRaw)
        )
      }
      didWork = true
    }

    if !pendingListScrollTos.isEmpty {
      let scrolls = pendingListScrollTos
      pendingListScrollTos.removeAll()
      for (_, entry) in scrolls {
        guard let list = entry.box.list else { continue }
        _ = list.scrollToProgrammatic(entry.offset, animated: entry.animated)
      }
      didWork = true
    }

    for cmd in pendingScrollCommands {
      _ = cmd.list.scrollToIndex(cmd.index, animated: cmd.animated)
      didWork = true
    }

    return didWork
  }

  func syncDynamicListSlotsAfterCommit() {
    for list in trackedLists.allObjects where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }
  }

  func insertChild(parent: UIView, child: UIView, index: Int) {
    if let root = portalRootView, parent === root {
      let key = ObjectIdentifier(child)
      if let meta = portalMetaByView[key] {
        registerPortalView(child, hostId: meta.hostId, portalId: meta.portalId)
      }
      return
    }
    if let container = parent as? BakeNativeChildContainer {
      let slot = container.contentView(forChildAt: index)
      if slot !== parent {
        insertChild(parent: slot, child: child, index: 0)
        return
      }
    }
    if let list = parent as? BakeCollectionList {
      slotToList[ObjectIdentifier(child)] = WeakListBox(list)
      list.registerSlot(child, at: index)
      return
    }
    if child.bakeIsHoistedOverlay || child.bakeIsPinnedChrome {
      return
    }
    if child.superview !== parent {
      if let oldParent = child.superview {
        bakeNoteRemovingSubview(child, from: oldParent)
      }
      child.removeFromSuperview()
      // The core's index counts children only: a background the view draws in a subview
      // (padding-box background, background image) is not one.
      if let count = (parent as? BakeView)?.plainSubviewCount {
        parent.insertSubview(child, at: min(max(0, index), count))
      } else {
        let subviews = parent.subviews
        if index < subviews.count,
           let before = subviews.lazy.filter({ !($0 is BakeDecorationView) }).dropFirst(max(0, index)).first {
          parent.insertSubview(child, belowSubview: before)
        } else {
          parent.addSubview(child)
        }
      }
      if !(child is BakeDecorationView) && (child.layer.zPosition < 0 || parent.bakeHasNegativeZContentSubview) {
        bakeSyncNegativeZSubviewOrder(in: parent)
      }
    }
    if !(parent is BakeText) && parent.accessibilityTraits == .staticText && parent.isAccessibilityElement {
      parent.isAccessibilityElement = false
    }
    if child.isAccessibilityElement && child.accessibilityTraits.contains(.button) {
      Self.openHeading(parent)
    }
    if let sv = findScrollView(for: child, isFixed: false) {
      sv.markContentSizeDirty()
    }
    if !pendingSticky.isEmpty {
      var touched: [ObjectIdentifier: BakeScrollView] = [:]
      flushPendingSticky(in: child, touchedScrollViews: &touched)
      for sv in touched.values {
        sv.applyStickyOffsets()
      }
    }
    if let sui = portalHosts[ObjectIdentifier(parent)]?.host {
      sui.portalContentDidLayout(parent)
    }
  }

  func removeChild(parent: UIView, child: UIView) {
    let key = ObjectIdentifier(child)
    if let sui = portalHosts.removeValue(forKey: key)?.host {
      sui.removePortalChild(child)
      return
    }
    if let root = portalRootView, parent === root {
      if let meta = portalMetaByView[key] {
        pendingPortalsByHostId[meta.hostId]?.removeAll { $0.box.view == nil || $0.box.view === child }
      }
      return
    }
    if let list = parent as? BakeCollectionList {
      slotToList.removeValue(forKey: key)
      pendingSlotMeasurements.removeValue(forKey: key)
      let unboundIdx = list.unregisterSlot(child, deferCallbacks: true)
      pendingSlotUnregisters.append(PendingSlotUnregister(
        listBox: WeakListBox(list),
        slotBox: WeakViewBox(child),
        unboundSlotIndex: unboundIdx
      ))
      return
    }
    let wasFixed = child.bakeIsFixedPosition
    if let sv = findScrollView(for: child, isFixed: wasFixed) {
      sv.setSticky(view: child, constraint: nil)
    } else if let sv = findScrollView(for: parent, isFixed: wasFixed) {
      sv.setSticky(view: child, constraint: nil)
    }
    if wasFixed {
      child.bakeIsFixedPosition = false
      fixedViewCount = max(0, fixedViewCount - 1)
    }
    child.bakeHasStickyConstraint = false
    child.bakeIsHoistedOverlay = false
    child.bakeHoistedOriginOffset = nil
    child.bakeStickyOffset = .zero
    pendingSticky.removeValue(forKey: ObjectIdentifier(child))
    if let superview = child.superview {
      bakeNoteRemovingSubview(child, from: superview)
    }
    child.removeFromSuperview()
    if let sui = portalHosts[ObjectIdentifier(parent)]?.host {
      sui.portalContentDidLayout(parent)
    }
  }

  private func findScrollView(for view: UIView, isFixed: Bool) -> BakeScrollView? {
    var cur = view.superview
    var outermost: BakeScrollView?
    var reachedRoot = (rootView == nil)
    while let v = cur {
      if let sv = v as? BakeScrollView {
        if !isFixed { return sv }
        outermost = sv
      }
      if let rv = rootView, v === rv {
        reachedRoot = true
        break
      }
      cur = v.superview
    }
    return isFixed ? (reachedRoot ? outermost : nil) : outermost
  }

  private func flushPendingSticky(in view: UIView, touchedScrollViews: inout [ObjectIdentifier: BakeScrollView]) {
    guard !pendingSticky.isEmpty else { return }
    let key = ObjectIdentifier(view)
    if let pending = pendingSticky[key] {
      let isFixed = BakeEventFlagDecoder.isFixedPosition(edgeMask: pending.edge_mask)
      if let sv = findScrollView(for: view, isFixed: isFixed) {
        pendingSticky.removeValue(forKey: key)
        sv.setSticky(view: view, constraint: pending)
        touchedScrollViews[ObjectIdentifier(sv)] = sv
      }
    }
    if pendingSticky.isEmpty { return }
    for sub in view.subviews {
      flushPendingSticky(in: sub, touchedScrollViews: &touchedScrollViews)
      if pendingSticky.isEmpty { return }
    }
  }

  func setSticky(view: UIView, constraint: bake_sticky_constraint?) {
    let wasFixed = view.bakeIsFixedPosition
    let isNowFixed = constraint.map { BakeEventFlagDecoder.isFixedPosition(edgeMask: $0.edge_mask) } ?? false
    let hasSticky = constraint.map { BakeEventFlagDecoder.hasStickyConstraint(edgeMask: $0.edge_mask) } ?? false
    let targetSv: BakeScrollView? = constraint != nil ? findScrollView(for: view, isFixed: isNowFixed) : nil
    if (constraint == nil || wasFixed != isNowFixed),
       let prevSv = findScrollView(for: view, isFixed: wasFixed),
       prevSv !== targetSv
    {
      prevSv.setSticky(view: view, constraint: nil)
    }
    if wasFixed != isNowFixed {
      fixedViewCount = max(0, fixedViewCount + (isNowFixed ? 1 : -1))
    }
    view.bakeIsFixedPosition = isNowFixed
    view.bakeHasStickyConstraint = hasSticky
    if let constraint {
      if let sv = targetSv {
        pendingSticky.removeValue(forKey: ObjectIdentifier(view))
        sv.setSticky(view: view, constraint: constraint)
      } else {
        pendingSticky[ObjectIdentifier(view)] = constraint
      }
    } else {
      pendingSticky.removeValue(forKey: ObjectIdentifier(view))
      view.bakeStickyOffset = .zero
    }
  }

  func setStickyForTesting(
    view: UIView,
    edgeMask: UInt32,
    insetTop: Float = 0,
    insetRight: Float = 0,
    insetBottom: Float = 0,
    insetLeft: Float = 0,
    flowX: Float = 0,
    flowY: Float = 0,
    flowW: Float = 0,
    flowH: Float = 0,
    limitX: Float = 0,
    limitY: Float = 0,
    limitW: Float = 0,
    limitH: Float = 0
  ) {
    var c = bake_sticky_constraint()
    c.edge_mask = edgeMask
    c.inset_top = insetTop
    c.inset_right = insetRight
    c.inset_bottom = insetBottom
    c.inset_left = insetLeft
    c.flow_x = flowX
    c.flow_y = flowY
    c.flow_w = flowW
    c.flow_h = flowH
    c.limit_x = limitX
    c.limit_y = limitY
    c.limit_w = limitW
    c.limit_h = limitH
    setSticky(view: view, constraint: edgeMask == 0 ? nil : c)
  }
}
#endif
