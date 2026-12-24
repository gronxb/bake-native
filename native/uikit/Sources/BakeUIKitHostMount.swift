#if canImport(UIKit)
import CBakeNativeRust
import CoreFoundation
import CoreText
import Foundation
import UIKit

extension BakeUIKitHost {
  func released(_ v: UIView) {
    setBackdropBlur(0, on: v)
    pendingBindings.removeValue(forKey: ObjectIdentifier(v))
    if let removedNode = viewToNode.removeValue(forKey: ObjectIdentifier(v)) {
      handlerBindings.removeValue(forKey: removedNode)
    }
    (v as? BakeScrollView)?.nodePtr = nil
    let key = ObjectIdentifier(v)
    if stickyPlacements[key] != nil { setSticky(view: v, constraint: nil) }
    if let sui = portalHosts.removeValue(forKey: key)?.host {
      sui.removePortalChild(v)
    }
    if let meta = portalMetaByView.removeValue(forKey: key) {
      pendingPortalsByHostId[meta.hostId]?.removeAll { $0.box.view == nil || $0.box.view === v }
    }
    if let hostId = swiftUiHostIdByView.removeValue(forKey: key) {
      if swiftUiHostsById[hostId]?.host === v {
        swiftUiHostsById.removeValue(forKey: hostId)
        pendingPortalsByHostId.removeValue(forKey: hostId)
      }
    }
    pendingIntrinsicSizes.removeValue(forKey: key)
    pendingPortalWidths.removeValue(forKey: key)
    slotToList.removeValue(forKey: key)
    pendingListConfigs.removeValue(forKey: key)
    pendingListScrollTos.removeValue(forKey: key)
    pendingSlotMeasurements.removeValue(forKey: key)
    if let list = v as? BakeCollectionList {
      trackedLists.remove(list)
    }
    if v is BakeTabBarView {
      tabBarViewCount = max(0, tabBarViewCount - 1)
    } else if v is BakeHeaderView {
      headerViewCount = max(0, headerViewCount - 1)
    }
  }

  func applyFrame(_ v: UIView, _ rect: CGRect) {
    v.bakeLayoutFrame = rect
    if let sui = portalHosts[ObjectIdentifier(v)]?.host {
      let anchored = CGRect(origin: .zero, size: rect.size)
      if let framed = v.bakeFramedView {
        framed.applyFrame(anchored)
      } else {
        bakeApplyFrame(v, anchored)
      }
      sui.portalViewDidLayout(v, size: rect.size)
      return
    }
    if v.bakeIsPinnedChrome {
      return
    }
    if v.bakeIsHoistedOverlay {
      if let offset = v.bakeHoistedOriginOffset {
        let shifted = rect.offsetBy(dx: offset.x, dy: offset.y)
        if let framed = v.bakeFramedView {
          framed.applyFrame(shifted)
        } else {
          bakeApplyFrame(v, shifted)
        }
      }
      return
    }
    if let framed = v.bakeFramedView {
      framed.applyFrame(rect)
    } else {
      bakeApplyFrame(v, rect)
    }
    if let sui = v as? BakeSwiftUIHostView {
      sui.didApplyLayoutFrame(rect)
    }
    if let superview = v.superview, let sui = portalHosts[ObjectIdentifier(superview)]?.host {
      sui.portalContentDidLayout(superview)
    }
    if let sv = v.superview as? BakeScrollView {
      sv.markContentSizeDirty()
    }
    if let list = slotToList[ObjectIdentifier(v)]?.list {
      pendingSlotMeasurements[ObjectIdentifier(v)] = PendingSlotMeasurement(
        listBox: WeakListBox(list),
        slotBox: WeakViewBox(v),
        size: rect.size
      )
    }
  }

  func setFocus(_ v: UIView, focused: UInt8) {
    let host = self
    if focused != 0 {
      if host.pendingBlur === v { host.pendingBlur = nil }
      host.pendingFocus = nil
      let root = host.rootView as? BakeNativeRootView
      root?.placeLayersBeforeFocus()
      if let modal = root?.presentedModalVC?.viewIfLoaded, modal.window == nil, v.isDescendant(of: modal) {
        host.pendingFocus = v
        BakeFocusProbe.log("first try waits: the Modal has no window. \(BakeFocusProbe.state(v))")
      } else {
        let result = v.becomeFirstResponder()
        BakeFocusProbe.log("first try result=\(result) modal=\(root?.presentedModalVC != nil) \(BakeFocusProbe.state(v))")
      }
      return
    }
    if host.pendingFocus === v { host.pendingFocus = nil }
    if v.isFirstResponder {
      // The core sends blur before focus. Give UIKit the chance to transfer first
      // responder directly instead of dismissing and re-presenting the keyboard.
      host.pendingBlur = v
      DispatchQueue.main.async { [weak host, weak v] in
        guard let v, host?.pendingBlur === v else { return }
        host?.pendingBlur = nil
        if v.isFirstResponder { v.resignFirstResponder() }
      }
    }
  }

  /// The Modal with `surface` is on the screen, or closed before it was. The focus that waited for it ends its wait.
  func endPendingFocus(in surface: UIView?, shown: Bool) {
    guard let v = pendingFocus else {
      BakeFocusProbe.log("completion shown=\(shown): no focus waits")
      return
    }
    pendingFocus = nil
    guard shown, let surface, v.isDescendant(of: surface) else {
      BakeFocusProbe.log("completion shown=\(shown): the focus is dropped. \(BakeFocusProbe.state(v))")
      return
    }
    let result = v.becomeFirstResponder()
    BakeFocusProbe.log("completion result=\(result) \(BakeFocusProbe.state(v))")
  }

  func scroll(_ rawView: UIView, x: Float, y: Float, animated: UInt8) {
    if let list = rawView as? BakeCollectionList {
      pendingListScrollTos[ObjectIdentifier(list)] = PendingListScrollTo(
        box: WeakListBox(list), offset: CGPoint(x: CGFloat(x), y: CGFloat(y)), animated: animated != 0
      )
      scheduleCommandFlush()
      return
    }
    let apply: () -> Void = { [weak rawView] in
      guard let rawView, let sv = (rawView as? UIScrollView) ?? (rawView.superview as? UIScrollView) else { return }
      // A scroll command can follow a change to the content frame in the same commit
      // (including RTL root horizontal overflow applied to `pageContentView` inside `pageScrollView`).
      if rawView === sv, let bsv = sv as? BakeScrollView {
        bsv.updateContentSizeIfNeeded()
      } else {
        var maxW = sv.contentSize.width
        var maxH = sv.contentSize.height
        for sub in rawView.subviews {
          if sub.frame.maxX > maxW { maxW = sub.frame.maxX }
          if sub.frame.maxY > maxH { maxH = sub.frame.maxY }
        }
        let nextW = max(maxW, sv.bounds.width)
        let nextH = max(maxH, sv.bounds.height)
        if abs(sv.contentSize.width - nextW) > 0.5 || abs(sv.contentSize.height - nextH) > 0.5 {
          sv.contentSize = CGSize(width: nextW, height: nextH)
          if rawView !== sv {
            rawView.frame = CGRect(x: 0, y: 0, width: nextW, height: nextH)
          }
        }
      }
      let maxX = max(0, sv.contentSize.width - sv.bounds.width + sv.adjustedContentInset.left + sv.adjustedContentInset.right)
      let maxY = max(0, sv.contentSize.height - sv.bounds.height + sv.adjustedContentInset.top + sv.adjustedContentInset.bottom)
      let cx = min(max(0, CGFloat(x)), maxX) - sv.adjustedContentInset.left
      let cy = min(max(0, CGFloat(y)), maxY) - sv.adjustedContentInset.top
      sv.setContentOffset(CGPoint(x: cx, y: cy), animated: animated != 0)
    }
    if docPtr == nil { apply() } else { enqueueCommand(apply) }
  }

  // Generic controls without a creation subtype need a document lookup after commit.
  // Copy the borrowed value before leaving the patch callback.
  func queueControl(_ control: BakeControlContainer, patch: BakeControlPatch) {
    let value = BakeHostPayloads.string(patch.value_ptr, patch.value_len)
    let disabled = patch.disabled != 0
    let checked = patch.checked != 0
    let numeric = patch.numeric_value
    enqueueCommand { [weak self, weak control] in
      guard let self, let control, let node = self.findNode(for: control) else { return }
      let kind = bake_native_node_control_kind(node)
      guard kind != 0 else { return }
      control.applyControl(kind: kind, value: value, checked: checked, disabled: disabled, numericValue: numeric)
    }
  }

  func afterPatch(_ work: @escaping () -> Void) {
    if applyingPatch { enqueueCommand(work) } else { work() }
  }

  func enqueueCommand(_ work: @escaping () -> Void) {
    pendingCommands.append(work)
    scheduleCommandFlush()
  }

  private func scheduleCommandFlush() {
    guard !commandFlushScheduled else { return }
    commandFlushScheduled = true
    DispatchQueue.main.async { [weak self] in
      self?.commandFlushScheduled = false
      self?.flushPendingListUpdates()
    }
  }

  // Called only after a Rust entry point returns. A recycled ID cannot bind a replacement view.
  func flushBindings() {
    let bindings = pendingBindings
    pendingBindings.removeAll(keepingCapacity: true)
    guard let doc = docPtr else { return }
    for (_, (box, id, mask)) in bindings {
      guard let original = box.view, let node = doc.use({ core in bake_native_doc_node_by_id(core, id) }),
            let ptr = bake_native_node_view(node) else { continue }
      let view = bakeMountedView(ptr)
      guard view === original || (original as? BakeHostLeaf)?.mounted === view else { continue }
      setHandlers(view: view, node: node, mask: mask)
      if view is UISwitch || view is UIDatePicker || view is UIColorWell {
        nativeHost.bind(view, id: id, mask: mask)
      }
    }
  }
}
#endif
