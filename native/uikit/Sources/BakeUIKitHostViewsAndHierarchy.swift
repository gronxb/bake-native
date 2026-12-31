#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeUIKitHost {
  func createView(kind: UInt32) -> UIView {
    let view = makeView(kind: kind)
    assert(BakeHostText.fonts(of: view).map { $0 === fonts } ?? true, "a text view of a root without the fonts of the root")
    return view
  }

  private func makeView(kind: UInt32) -> UIView {
    viewsCreated += 1
    switch kind {
    case BAKE_VIEW_KIND_TEXT:
      let text = BakeText()
      text.fonts = fonts
      return text
    case BAKE_VIEW_KIND_LIST:
      let list = BakeCollectionList()
      // Lists created by the JS bundle itself already have a renderer during evaluation.
      // Only the earlier binary .baked file supplies pre-populated slots.
      if !isRuntimeReady && (rootView as? BakeNativeRootView)?.runtime == nil {
        list.beginAdoption()
      }
      trackedLists.add(list)
      installListFeedback(list)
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
      tf.fonts = fonts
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
      ta.fonts = fonts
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
    case BAKE_VIEW_KIND_CONTROL:
      let control = BakeControlContainer()
      control.fonts = fonts
      return control
    case BAKE_VIEW_KIND_HEADER:
      headerViewCount += 1
      let header = BakeHeaderView()
      header.fonts = fonts
      return header
    case BAKE_VIEW_KIND_TABBAR:
      let bar = BakeTabBarView()
      tabBars.append(bar)
      return bar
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
    if customTypeId == BAKE_CUSTOM_TYPE_HEADER { return createView(kind: BAKE_VIEW_KIND_HEADER) }
    if customTypeId == BAKE_CUSTOM_TYPE_TABBAR { return createView(kind: BAKE_VIEW_KIND_TABBAR) }
    if let custom = BakeNativeCustomViewRegistry.shared.create(typeId: customTypeId) {
      BakeCustomViewRoot.set(rootView as? BakeNativeRootView, of: custom)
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
      sui.model.fonts = fonts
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
    if customTypeId >= 100 { missingViewTypes.insert(customTypeId) }
    return createView(kind: kind)
  }

  func findNode(for view: UIView) -> OpaquePointer? {
    let key = ObjectIdentifier(view)
    if let cached = viewToNode[key] {
      return cached
    }
    guard !applyingPatch, let doc = docPtr, let root = doc.use({ core in bake_native_doc_root(core) }) else { return nil }
    var stack: [OpaquePointer] = [root]
    while let node = stack.popLast() {
      if let ptr = bake_native_node_view(node), bakeMountedView(ptr) === view {
        viewToNode[key] = node
        return node
      }
      var child = bake_native_node_first_child(node)
      while let c = child {
        stack.append(c)
        child = bake_native_node_next_sibling(c)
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
  /// Called synchronously after `bake_native_doc_commit` returns (outside Rust's mutable borrow) so
  /// SwiftUI hosts and `<BakeView>` portals settle on frame 1 without an async layout jump.
  func flushPendingLayoutUpdates() -> Bool {
    var applied = nativeHost.pendingFocusStyle
    nativeHost.pendingFocusStyle = false
    guard !pendingIntrinsicSizes.isEmpty || !pendingPortalWidths.isEmpty else { return applied }
    let intrinsics = pendingIntrinsicSizes
    let widths = pendingPortalWidths
    pendingIntrinsicSizes.removeAll()
    pendingPortalWidths.removeAll()
    for (_, entry) in intrinsics {
      guard let view = entry.box.view, let node = findNode(for: view) else { continue }
      bake_native_node_set_intrinsic_size(node, Float(entry.size.width), Float(entry.size.height))
      applied = true
    }
    if let key = Self.widthStyleKey {
      for (_, entry) in widths {
        guard let view = entry.box.view, let node = findNode(for: view) else { continue }
        bake_native_node_set_style(node, key, Double(entry.width), UInt8(BAKE_UNIT_POINT))
        applied = true
      }
    }
    return applied
  }

  func insertChild(parent: UIView, child: UIView, index: Int, sourceIndex: Int? = nil) {
    if let root = portalRootView, parent === root {
      let key = ObjectIdentifier(child)
      if let meta = portalMetaByView[key] {
        registerPortalView(child, hostId: meta.hostId, portalId: meta.portalId)
      }
      return
    }
    if type(of: parent) != BakeView.self, !(parent is BakeScrollView),
       let container = parent as? BakeNativeChildContainer {
      // Separate native canvases belong to source children even when the
      // core paints them in a different order within a shared parent.
      let slot = container.contentView(forChildAt: sourceIndex ?? index)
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
    // The core moves a view to another parent with one insertion. Its old parent forgets it first.
    if child.superview !== parent, let root = rootView as? BakeNativeRootView {
      if let from = root.hoistedFixedParent(of: child) {
        if from !== parent { removeChild(parent: from, child: child) }
      } else if let from = child.superview {
        root.willRemoveFixedSibling(child, from: from)
      }
    }
    if child.bakeIsHoistedOverlay || child.bakeIsPinnedChrome {
      guard let root = rootView as? BakeNativeRootView else { return }
      guard root.isHoistedFixed(child, from: parent) else {
        root.moveHoistedOverlay(child, to: index, in: parent)
        return
      }
      if root.moveHoistedFixedSibling(child, to: index, in: parent) { return }
      // The scrim itself, or a view that goes behind it: back into the page first.
      removeChild(parent: parent, child: child)
    }
    if child.superview === parent {
      // A view that stays in its superview keeps first responder, touches and animations.
      var index = index
      if let root = rootView as? BakeNativeRootView {
        root.willRemoveFixedSibling(child, from: parent)
        index = root.fixedParentInsertionIndex(index, in: parent)
      }
      if let box = parent as? BakeView, let count = box.plainSubviewCount {
        box.moveSubview(child, to: min(max(0, index), count - 1))
      } else {
        let others = parent.subviews.lazy.filter { !($0 is BakeDecorationView) && $0 !== child }
        if let before = others.dropFirst(max(0, index)).first {
          parent.insertSubview(child, belowSubview: before)
        } else {
          parent.bringSubviewToFront(child)
        }
      }
    } else {
      // A fixed child behind the scrim is still its child for the core: forget its old index first.
      (rootView as? BakeNativeRootView)?.willRemoveFixedSibling(child, from: parent)
      let index = (rootView as? BakeNativeRootView)?.fixedParentInsertionIndex(index, in: parent) ?? index
      // No `removeFromSuperview` first: a view that UIKit moves inside the window keeps first responder.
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
      updateStickyOwners(in: child)
    }
    bakeRestoreClipBackdrops(around: child, in: parent)
    if !(parent is BakeText) && parent.accessibilityTraits == .staticText && parent.isAccessibilityElement {
      parent.isAccessibilityElement = false
    }
    if child.isAccessibilityElement && child.accessibilityTraits.contains(.button) {
      Self.openHeading(parent)
    }
    if let sv = findScrollView(for: child, isFixed: false) {
      sv.markContentSizeDirty()
    }
    if let sui = portalHosts[ObjectIdentifier(parent)]?.host {
      sui.portalContentDidLayout(parent)
    }
  }

  func removeChild(parent: UIView, child: UIView) {
    BakeTextInput.endFocusEvent(in: child)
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
    (rootView as? BakeNativeRootView)?.willRemoveFixedSibling(child, from: parent)
    // A paint-order move reuses the sticky constraint across detach and attach.
    if child.bakeIsHoistedOverlay && stickyPlacements[key] == nil {
      child.bakeIsFixedPosition = false
    }
    child.bakeIsHoistedOverlay = false
    child.bakeHoistedOriginOffset = nil
    // A native bar that comes back goes into the page first, as a new one does.
    if child.bakeIsPinnedChrome { child.bakeIsPinnedChrome = false }
    child.removeFromSuperview()
    updateStickyOwners(in: child)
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

  // A move may change a fixed descendant's outermost scroll view even when
  // its nearest scroller stays put. Keep the constraint through detachment.
  private func updateStickyOwners(in view: UIView) {
    guard !stickyPlacements.isEmpty else { return }
    if let placement = stickyPlacements[ObjectIdentifier(view)] {
      setSticky(view: view, constraint: placement.constraint)
    }
    for child in view.subviews { updateStickyOwners(in: child) }
  }

  func setSticky(view: UIView, constraint: bake_sticky_constraint?) {
    let key = ObjectIdentifier(view)
    let previous = stickyPlacements[key]?.scroll
    let wasFixed = view.bakeIsFixedPosition
    let mask = constraint?.edge_mask ?? 0
    let fixed = BakeEventFlagDecoder.isFixedPosition(edgeMask: mask)
    let active = BakeEventFlagDecoder.hasStickyConstraint(edgeMask: mask)
    let scroll = active ? findScrollView(for: view, isFixed: fixed) : nil
    if previous !== scroll { previous?.setSticky(view: view, constraint: nil) }
    if wasFixed != fixed { fixedViewCount = max(0, fixedViewCount + (fixed ? 1 : -1)) }
    view.bakeIsFixedPosition = fixed
    view.bakeHasStickyConstraint = active
    if active, let constraint {
      stickyPlacements[key] = StickyPlacement(constraint: constraint, scroll: scroll)
      scroll?.setSticky(view: view, constraint: constraint)
    } else {
      stickyPlacements.removeValue(forKey: key)
      view.bakeStickyOffset = .zero
    }
  }
}
#endif
