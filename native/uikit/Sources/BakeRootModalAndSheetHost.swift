#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeNativeRootView {
  // MARK: - Top-Layer Overlay + Full-Screen Backdrop Scrim

  func overlayHostContainer() -> UIView? {
    if let navView = nearestViewController()?.navigationController?.view {
      return navView
    }
    if let vcView = nearestViewController()?.view {
      return vcView
    }
    return window
  }

  private func ensureOverlayBackdropViews() -> (BakeOverlayContainerView, UIView) {
    if let container = overlayContainerView, let scrim = scrimView {
      return (container, scrim)
    }
    let container = BakeOverlayContainerView()
    observeActivePress(in: container, surface: .page)
    container.backgroundColor = .clear
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.onAccessibilityEscape = { [weak self] in self?.dispatchCloseRequest() ?? false }

    let scrim = UIView()
    scrim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrim.isAccessibilityElement = false
    container.addSubview(scrim)

    let dismissKb = BakeDismissKeyboardTapGesture { [weak container] _ in
      container?.endEditing(true)
    }
    container.addGestureRecognizer(dismissKb)

    overlayContainerView = container
    scrimView = scrim
    overlayDismissKeyboardTap = dismissKb
    return (container, scrim)
  }

  /// Core decides `:focus-visible` by the last input, so it hears of every hardware key.
  func noteKeyDown(_ presses: Set<UIPress>) {
    guard let doc else { return }
    for case let key? in presses.map(\.key) {
      let shortcut = !key.modifierFlags.isDisjoint(with: [.control, .alternate, .command])
      doc.use { core in bake_native_doc_note_key_down(core, shortcut ? 1 : 0) }
    }
  }

  /// Escape and VoiceOver escape go to the active layer, then BackHandler.
  @discardableResult
  func dispatchCloseRequest() -> Bool {
    guard let rt = runtime else { return false }
    let flags = "closerequest".withCString { tPtr in
      rt.use { js in bake_jsi_dispatch_event(js, nil, tPtr, 0, nil) }
    }
    updateMotionLink()
    schedulePostCommitChromeSync()
    return flags != 0
  }

  private func collectActiveOverlaysIntoScratch(doc: BakeDocument) -> Int {
    activeOverlayScratch.removeAll(keepingCapacity: true)
    let count = doc.use { core in bake_native_doc_overlay_count(core) }
    guard count > 0 else { return 0 }
    if activeOverlayScratch.capacity < Int(count) {
      activeOverlayScratch.reserveCapacity(Int(count))
    }
    for i in 0..<count {
      var raw = bake_overlay_entry()
      guard doc.use({ core in bake_native_doc_overlay_at(core, i, &raw) }) != 0, let ptr = raw.view else { continue }
      let view = Unmanaged<UIView>.fromOpaque(ptr).takeUnretainedValue()
      activeOverlayScratch.append(ResolvedOverlayEntry(
        view: view,
        rect: CGRect(
          x: CGFloat(raw.x),
          y: CGFloat(raw.y),
          width: CGFloat(raw.width),
          height: CGFloat(raw.height)
        ),
        isModal: raw.is_modal != 0,
        explicit: raw.explicit_layer != 0,
        trapFocus: raw.trap_focus != 0,
        inWindow: raw.in_window != 0
      ))
    }
    return activeOverlayScratch.count
  }

  /// The first collected layer that belongs to the window, or their count.
  private func firstWindowLayer() -> Int {
    activeOverlayScratch.firstIndex { $0.inWindow } ?? activeOverlayScratch.count
  }

  private func restoreHoistedRecord(_ rec: HoistedOverlayRecord, from container: UIView?) {
    guard let v = rec.view else { return }
    v.bakeIsHoistedOverlay = false
    v.bakeHoistedOriginOffset = nil
    v.accessibilityViewIsModal = rec.prevA11yModal
    v.accessibilityElementsHidden = rec.prevA11yElementsHidden
    if let container, v.superview === container {
      if let origParent = rec.originalParent {
        // No `removeFromSuperview` first: a view that UIKit moves inside the window keeps first responder.
        let idx = max(0, min(rec.originalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
      } else {
        v.removeFromSuperview()
      }
      let rawFrame = v.bakeLayoutFrame
      if let framed = v as? BakeFramedView {
        framed.applyFrame(rawFrame)
      } else {
        bakeApplyFrame(v, rawFrame)
      }
    }
  }

  private func restoreAllHoisted(_ records: inout [HoistedOverlayRecord], from container: UIView?) {
    guard !records.isEmpty else { return }
    while let rec = records.popLast() {
      restoreHoistedRecord(rec, from: container)
    }
  }

  private func isHoistedSliceUnchanged(
    entries: [ResolvedOverlayEntry],
    range: Range<Int>,
    container: UIView,
    baseSubviewIdx: Int,
    records: [HoistedOverlayRecord]
  ) -> Bool {
    let count = range.count
    guard records.count == count else { return false }
    let subviews = container.subviews
    guard subviews.count >= baseSubviewIdx + count else { return false }
    for i in 0..<count {
      let entry = entries[range.lowerBound + i]
      let rec = records[i]
      guard rec.view === entry.view else { return false }
      guard entry.view.superview === container else { return false }
      guard subviews[baseSubviewIdx + i] === entry.view else { return false }
      guard rec.lastRect == entry.rect,
            rec.lastIsModal == entry.isModal,
            rec.lastExplicit == entry.explicit,
            rec.lastTrapFocus == entry.trapFocus,
            entry.view.bakeStickyOffset == .zero
      else { return false }
    }
    return true
  }

  private func reconcileHoisted(
    entries: [ResolvedOverlayEntry],
    range: Range<Int>,
    into container: UIView,
    baseSubviewIdx: Int,
    records: inout [HoistedOverlayRecord]
  ) {
    retainedOverlayScratch.removeAll(keepingCapacity: true)
    defer { retainedOverlayScratch.removeAll(keepingCapacity: true) }
    for rec in records {
      guard let v = rec.view else { continue }
      var kept = false
      for idx in range {
        if entries[idx].view === v {
          kept = true
          break
        }
      }
      if kept {
        retainedOverlayScratch.append(rec)
      } else {
        restoreHoistedRecord(rec, from: container)
      }
    }
    records.removeAll(keepingCapacity: true)
    for idx in range {
      let entry = entries[idx]
      let v = entry.view
      var rec: HoistedOverlayRecord?
      for existing in retainedOverlayScratch where existing.view === v {
        rec = existing
        break
      }
      var nextRec = rec ?? HoistedOverlayRecord(
        view: v,
        originalParent: v.superview,
        originalIndex: v.superview?.subviews.firstIndex(of: v) ?? 0,
        prevA11yModal: v.accessibilityViewIsModal,
        prevA11yElementsHidden: v.accessibilityElementsHidden,
        lastAppliedA11yHidden: v.accessibilityElementsHidden,
        lastAppliedA11yModal: v.accessibilityViewIsModal
      )
      nextRec.lastRect = entry.rect
      nextRec.lastIsModal = entry.isModal
      nextRec.lastExplicit = entry.explicit
      nextRec.lastTrapFocus = entry.trapFocus
      if !v.bakeIsHoistedOverlay { v.bakeIsHoistedOverlay = true }
      if v.superview !== container {
        container.addSubview(v)
        overlayReparentCount += 1
      }
      records.append(nextRec)
    }
    retainedOverlayScratch.removeAll(keepingCapacity: true)

    // Reorder ONLY starting from the first slot whose z-order differs from core stack order.
    let subviews = container.subviews
    var firstMismatch = records.count
    for i in 0..<records.count {
      if baseSubviewIdx + i >= subviews.count || subviews[baseSubviewIdx + i] !== records[i].view {
        firstMismatch = i
        break
      }
    }
    if firstMismatch < records.count {
      for i in firstMismatch..<records.count {
        if let v = records[i].view {
          container.bringSubviewToFront(v)
          overlayReorderCount += 1
        }
      }
    }
  }

  private func reconcileLegacySingleHoisted(_ view: UIView, into container: UIView) {
    activeOverlayScratch.removeAll(keepingCapacity: true)
    activeOverlayScratch.append(ResolvedOverlayEntry(
      view: view,
      rect: .null,
      isModal: false,
      explicit: false,
      trapFocus: false,
      inWindow: false
    ))
    reconcileHoisted(
      entries: activeOverlayScratch,
      range: 0..<1,
      into: container,
      baseSubviewIdx: 1,
      records: &hoistedOverlays
    )
    activeOverlayScratch.removeAll(keepingCapacity: true)
  }

  /// A dialog or sheet that is shown elsewhere got a new core index. It goes back there when it closes.
  func moveHoistedOverlay(_ child: UIView, to index: Int, in parent: UIView) {
    let index = index + parent.subviews.prefix { $0 is BakeDecorationView }.count
    for i in hoistedOverlays.indices where hoistedOverlays[i].view === child {
      hoistedOverlays[i].originalIndex = index
    }
    for i in hoistedModals.indices where hoistedModals[i].view === child {
      hoistedModals[i].originalIndex = index
    }
    if hoistedSheetView === child { hoistedSheetOriginalIndex = index }
  }

  func teardownOverlayBackdrop() {
    lastOverlayBackdropValid = false
    restoreAllHoisted(&hoistedOverlays, from: overlayContainerView)
    overlayContainerView?.isHidden = true
    overlayContainerView?.removeFromSuperview()
  }

  // MARK: - Modal Overlay Lifecycle

  private func applyModalViewportAndCommit(size: CGSize, insets: UIEdgeInsets) {
    guard let doc, size.width > 0, size.height > 0 else { return }
    let changed = !modalViewportActive
      || BakeRootLayoutLogic.viewportSizeChanged(next: size, previous: lastModalViewportSize, fitsContent: false)
      || !edgeInsetsEqual(lastModalSafeInsets, insets)
    guard changed else { return }
    modalViewportActive = true
    lastModalViewportSize = size
    lastModalSafeInsets = insets
    doc.use { core in bake_native_doc_set_modal_viewport(
      core,
      Float(size.width),
      Float(size.height),
      Float(insets.top),
      Float(insets.right),
      Float(insets.bottom),
      Float(insets.left)
    ) }
    var stats = bake_commit_stats()
    doc.use { core in bake_native_doc_commit_current(core, &stats) }
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    applyHoistedModalFrame()
    schedulePostCommitChromeSync()
  }

  func applyHoistedModalFrame() {
    for rec in hoistedModals {
      guard let modalView = rec.view else { continue }
      let rawFrame = (modalView.bakeLayoutFrame.width > 0 || modalView.bakeLayoutFrame.height > 0)
        ? modalView.bakeLayoutFrame
        : modalView.frame
      // With a modal viewport the core already emits window coordinates. Keep forwarding
      // later frame changes through the same host path, including keyboard resizes.
      modalView.bakeHoistedOriginOffset = .zero
      modalView.bakeStickyOffset = .zero
      host.applyFrame(modalView, rawFrame)
    }
  }

  /// Without `closed` at the end of the document: `self` can be in its `deinit` then, so no closure may take it.
  func teardownModalOverlay(closed: (() -> Void)? = nil) {
    lastModalBackdropValid = false
    host.endPendingFocus(in: nil, shown: false)
    restoreAllHoisted(&hoistedModals, from: presentedModalVC?.view)
    if modalViewportActive {
      modalViewportActive = false
      lastModalViewportSize = .zero
      lastModalSafeInsets = .zero
      if let doc {
        doc.use { core in bake_native_doc_clear_modal_viewport(core) }
      }
    }
    if let vc = presentedModalVC {
      presentedModalVC = nil
      vc.onViewportChange = nil
      vc.onEscapeKey = nil
      vc.onKeyDown = nil
      if vc.presentingViewController != nil && !vc.isBeingDismissed {
        vc.dismiss(animated: false, completion: closed)
      } else if let closed {
        // The host app dismisses it already, so UIKit takes no completion from here.
        host.enqueueCommand(closed)
      }
    }
  }

  private func applyOverlayEntryFrame(
    _ entry: ResolvedOverlayEntry,
    record: inout HoistedOverlayRecord,
    in container: UIView,
    rootOrigin: CGPoint,
    vpH: CGFloat
  ) {
    let rawRect = (entry.rect.width > 0 || entry.rect.height > 0)
      ? entry.rect
      : ((entry.view.bakeLayoutFrame.width > 0 || entry.view.bakeLayoutFrame.height > 0)
        ? entry.view.bakeLayoutFrame
        : entry.view.frame)
    var hoistedRect = CGRect(
      x: rootOrigin.x + rawRect.origin.x,
      y: rootOrigin.y + rawRect.origin.y,
      width: rawRect.width,
      height: rawRect.height
    )
    if vpH > 0 && rawRect.origin.y > 20 && abs((rawRect.origin.y + rawRect.height) - vpH) <= 24.0 {
      hoistedRect = fittedSheetFrame(entry.view, frame: hoistedRect, bottom: container.bounds.maxY)
    }
    if entry.view.bakeHoistedOriginOffset != nil { entry.view.bakeHoistedOriginOffset = nil }
    if entry.view.bakeStickyOffset != .zero { entry.view.bakeStickyOffset = .zero }
    if record.lastAppliedFrame != hoistedRect || entry.view.frame != hoistedRect {
      if let framed = entry.view as? BakeFramedView {
        framed.applyFrame(hoistedRect)
      } else {
        bakeApplyFrame(entry.view, hoistedRect)
      }
      record.lastAppliedFrame = hoistedRect
    }
  }

  /// The commit that opens a layer also focuses a field in it. The layer moves first, then the field gets the focus.
  func placeLayersBeforeFocus() {
    if chromeSyncScheduled { syncOverlayBackdrop() }
  }

  func syncOverlayBackdrop() {
    guard !fitsContent, let doc else { return }
    defer { activeOverlayScratch.removeAll(keepingCapacity: true) }

    var activeCount = collectActiveOverlaysIntoScratch(doc: doc)
    if activeCount == 0 {
      if presentedModalVC != nil || !hoistedModals.isEmpty {
        teardownModalOverlay(closed: { [weak self] in self?.reportKeyboardAfterModalChange() })
      }
      syncLegacyFixedOverlayOrScrim(doc: doc)
      return
    }

    let useModalVC = activeOverlayScratch[activeCount - 1].inWindow && window != nil
    var modalStart = useModalVC ? firstWindowLayer() : activeCount
    let overlayEnd = modalStart

    if (presentedSheetVC != nil || hoistedSheetView != nil) && doc.use({ core in bake_native_doc_open_sheet_view(core) }) == nil {
      teardownOpenSheet(animated: false)
    }
    if !useModalVC {
      if presentedModalVC != nil || !hoistedModals.isEmpty {
        // Restore views leaving modalVC to their DOM parents before overlayContainerView adopts them.
        teardownModalOverlay(closed: { [weak self] in self?.reportKeyboardAfterModalChange() })
      }
    } else {
      if fixedOverlayContainer != nil || !hoistedFixedForegroundViews.isEmpty {
        teardownFixedOverlay()
      }
      // A layer that went below an open modal goes to its own parent first, so the card remembers that one.
      for i in 0..<overlayEnd {
        let lowered = activeOverlayScratch[i].view
        guard let j = hoistedModals.firstIndex(where: { $0.view === lowered }) else { continue }
        restoreHoistedRecord(hoistedModals.remove(at: j), from: presentedModalVC?.view)
      }
    }

    // 1. Page-level hoisted overlays: all entries below the first modal.
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let vpH = viewportView.bounds.height > 0 ? viewportView.bounds.height : viewportSize.height
    let backdropArgb = doc.use { core in bake_native_doc_overlay_backdrop_argb(core) }
    let backdropAlpha = (backdropArgb >> 24) & 0xFF

    if overlayEnd > 0, window != nil, let hostContainer = overlayHostContainer() {
      if fixedOverlayContainer != nil || !hoistedFixedForegroundViews.isEmpty {
        teardownFixedOverlay()
      }
      var anyBlocking = false
      var allExplicit = true
      for i in 0..<overlayEnd {
        if activeOverlayScratch[i].isModal { anyBlocking = true }
        if !activeOverlayScratch[i].explicit { allExplicit = false }
      }
      let allPassThrough = !anyBlocking
      let scrimHidden = allPassThrough || (backdropAlpha == 0 && allExplicit)

      let overlayUnchanged: Bool = {
        guard let container = overlayContainerView,
              scrimView != nil,
              !container.isHidden,
              container.superview === hostContainer,
              hostContainer.subviews.last === container,
              container.bounds == hostContainer.bounds,
              container.bounds == lastOverlayContainerBounds,
              lastOverlayBackdropValid && lastOverlayBackdropArgb == backdropArgb,
              lastOverlayPassThrough == allPassThrough,
              lastOverlayScrimHidden == scrimHidden,
              lastOverlayViewportHeight == vpH
        else { return false }
        let rootOrigin = container.convert(viewportView.frame.origin, from: self)
        guard rootOrigin == lastOverlayRootOrigin else { return false }
        return isHoistedSliceUnchanged(
          entries: activeOverlayScratch,
          range: 0..<overlayEnd,
          container: container,
          baseSubviewIdx: 1,
          records: hoistedOverlays
        )
      }()

      if !overlayUnchanged {
        overlaySyncMutationCount += 1
        let (container, scrim) = ensureOverlayBackdropViews()
        container.attach(to: hostContainer, aboveInlineModalIn: nil)
        if container.isHidden { container.isHidden = false }
        if scrim.frame != container.bounds { scrim.frame = container.bounds }
        if !lastOverlayBackdropValid || lastOverlayBackdropArgb != backdropArgb {
          scrim.backgroundColor = backdropAlpha > 0 ? bakeColor(backdropArgb) : UIColor.black.withAlphaComponent(0.4)
        }
        if scrim.isHidden != scrimHidden { scrim.isHidden = scrimHidden }
        container.passesPointerThrough = allPassThrough

        reconcileHoisted(
          entries: activeOverlayScratch,
          range: 0..<overlayEnd,
          into: container,
          baseSubviewIdx: 1,
          records: &hoistedOverlays
        )

        let rootOrigin = container.convert(viewportView.frame.origin, from: self)
        var topTrapIdx: Int? = nil
        for i in stride(from: overlayEnd - 1, through: 0, by: -1) {
          if activeOverlayScratch[i].trapFocus {
            topTrapIdx = i
            break
          }
        }
        let containerA11yModal = (topTrapIdx != nil)
        if container.accessibilityViewIsModal != containerA11yModal {
          container.accessibilityViewIsModal = containerA11yModal
        }
        for i in 0..<overlayEnd {
          let entry = activeOverlayScratch[i]
          applyOverlayEntryFrame(entry, record: &hoistedOverlays[i], in: container, rootOrigin: rootOrigin, vpH: vpH)
          let desiredHidden = topTrapIdx.map { i < $0 } ?? false
          let desiredModal = topTrapIdx.map { i == $0 && $0 == overlayEnd - 1 } ?? false
          if hoistedOverlays[i].lastAppliedA11yHidden != desiredHidden || entry.view.accessibilityElementsHidden != desiredHidden {
            entry.view.accessibilityElementsHidden = desiredHidden
            hoistedOverlays[i].lastAppliedA11yHidden = desiredHidden
          }
          if hoistedOverlays[i].lastAppliedA11yModal != desiredModal || entry.view.accessibilityViewIsModal != desiredModal {
            entry.view.accessibilityViewIsModal = desiredModal
            hoistedOverlays[i].lastAppliedA11yModal = desiredModal
          }
        }
        if container.superview?.subviews.last !== container {
          container.superview?.bringSubviewToFront(container)
          overlayReorderCount += 1
        }
        lastOverlayBackdropArgb = backdropArgb
        lastOverlayBackdropValid = true
        lastOverlayPassThrough = allPassThrough
        lastOverlayScrimHidden = scrimHidden
        lastOverlayRootOrigin = rootOrigin
        lastOverlayViewportHeight = vpH
        lastOverlayContainerBounds = container.bounds
      }
    } else if overlayContainerView?.superview != nil || !hoistedOverlays.isEmpty {
      teardownOverlayBackdrop()
    }

    // 2. Full-screen modal presentation: hoist from the first blocking modal through the top
    //    of the stack in exact core order.
    if useModalVC, modalStart < activeCount {
      let targetStyle: UIUserInterfaceStyle =
        lastSystemBarIsDark == true ? .dark : traitCollection.userInterfaceStyle

      let modalUnchanged: Bool = {
        guard let modalVC = presentedModalVC,
              modalVC.presentingViewController != nil,
              modalVC.overrideUserInterfaceStyle == targetStyle,
              lastModalBackdropValid && lastModalBackdropArgb == backdropArgb,
              let win = window, win.bounds.width > 0, win.bounds.height > 0
        else { return false }
        let refSize = modalVC.view.bounds.width > 0 ? modalVC.view.bounds.size : win.bounds.size
        let refInsets = modalVC.view.window != nil ? modalVC.view.safeAreaInsets : win.safeAreaInsets
        guard modalViewportActive,
              !BakeRootLayoutLogic.viewportSizeChanged(next: refSize, previous: lastModalViewportSize, fitsContent: false),
              edgeInsetsEqual(lastModalSafeInsets, refInsets)
        else { return false }
        return isHoistedSliceUnchanged(
          entries: activeOverlayScratch,
          range: modalStart..<activeCount,
          container: modalVC.view,
          baseSubviewIdx: 1,
          records: hoistedModals
        )
      }()
      if modalUnchanged { return }
      overlaySyncMutationCount += 1

      let modalVC = presentedModalVC ?? {
        let vc = makeModalController()
        locale.applyDirection(to: vc)
        vc.onViewportChange = { [weak self] size, insets in
          self?.applyModalViewportAndCommit(size: size, insets: insets)
        }
        vc.onEscapeKey = { [weak self] in
          self?.dispatchCloseRequest()
        }
        vc.onKeyDown = { [weak self] presses in self?.noteKeyDown(presses) }
        presentedModalVC = vc
        observeActivePress(in: vc.view, surface: .modal)
        return vc
      }()
      modalVC.loadViewIfNeeded()
      if modalVC.overrideUserInterfaceStyle != targetStyle {
        modalVC.overrideUserInterfaceStyle = targetStyle
        modalVC.setNeedsStatusBarAppearanceUpdate()
      }

      if let win = window, win.bounds.width > 0, win.bounds.height > 0 {
        let refSize = modalVC.view.bounds.width > 0 ? modalVC.view.bounds.size : win.bounds.size
        let refInsets = modalVC.view.window != nil ? modalVC.view.safeAreaInsets : win.safeAreaInsets
        let viewportChanged = !modalViewportActive
          || BakeRootLayoutLogic.viewportSizeChanged(next: refSize, previous: lastModalViewportSize, fitsContent: false)
          || !edgeInsetsEqual(lastModalSafeInsets, refInsets)
        if viewportChanged {
          applyModalViewportAndCommit(size: refSize, insets: refInsets)
          activeCount = collectActiveOverlaysIntoScratch(doc: doc)
          modalStart = firstWindowLayer()
          guard modalStart < activeCount else { return }
        }
      }

      if !lastModalBackdropValid || lastModalBackdropArgb != backdropArgb {
        modalVC.scrimView.backgroundColor = bakeColor(backdropArgb)
        lastModalBackdropArgb = backdropArgb
        lastModalBackdropValid = true
      }
      if modalVC.scrimView.isHidden { modalVC.scrimView.isHidden = false }

      reconcileHoisted(
        entries: activeOverlayScratch,
        range: modalStart..<activeCount,
        into: modalVC.view,
        baseSubviewIdx: 1,
        records: &hoistedModals
      )

      let modalCount = activeCount - modalStart
      var topTrapIdx: Int? = nil
      for i in stride(from: modalCount - 1, through: 0, by: -1) {
        let e = activeOverlayScratch[modalStart + i]
        if e.trapFocus || e.isModal {
          topTrapIdx = i
          break
        }
      }
      for i in 0..<modalCount {
        let entry = activeOverlayScratch[modalStart + i]
        // The core gives window coordinates to each of these layers.
        let targetFrame = (entry.rect.width > 0 || entry.rect.height > 0)
          ? entry.rect
          : ((entry.view.bakeLayoutFrame.width > 0 || entry.view.bakeLayoutFrame.height > 0)
            ? entry.view.bakeLayoutFrame
            : entry.view.frame)
        if entry.view.bakeHoistedOriginOffset != .zero { entry.view.bakeHoistedOriginOffset = .zero }
        if entry.view.bakeStickyOffset != .zero { entry.view.bakeStickyOffset = .zero }
        if hoistedModals[i].lastAppliedFrame != targetFrame || entry.view.frame != targetFrame {
          host.applyFrame(entry.view, targetFrame)
          hoistedModals[i].lastAppliedFrame = targetFrame
        }
        let desiredHidden = topTrapIdx.map { i < $0 } ?? false
        let desiredModal = topTrapIdx.map { i == $0 && $0 == modalCount - 1 } ?? false
        if hoistedModals[i].lastAppliedA11yHidden != desiredHidden || entry.view.accessibilityElementsHidden != desiredHidden {
          entry.view.accessibilityElementsHidden = desiredHidden
          hoistedModals[i].lastAppliedA11yHidden = desiredHidden
        }
        if hoistedModals[i].lastAppliedA11yModal != desiredModal || entry.view.accessibilityViewIsModal != desiredModal {
          entry.view.accessibilityViewIsModal = desiredModal
          hoistedModals[i].lastAppliedA11yModal = desiredModal
        }
      }

      if modalVC.presentingViewController == nil && !modalVC.isBeingPresented,
         let topVC = BakeResourceLoader.topViewController(from: self),
         topVC !== modalVC,
         !topVC.isBeingDismissed
      {
        topVC.present(modalVC, animated: false) { [weak self, weak modalVC] in
          guard let self else { return }
          self.reportKeyboardAfterModalChange()
          guard let modalVC, self.presentedModalVC === modalVC else { return }
          self.host.endPendingFocus(in: modalVC.viewIfLoaded, shown: true)
        }
      }
    }
  }

  private func syncLegacyFixedOverlayOrScrim(doc: BakeDocument) {
    let fixedModal = syncOpenSheet(doc: doc)
    let backdropArgb = doc.use { core in bake_native_doc_overlay_backdrop_argb(core) }
    let backdropAlpha = (backdropArgb >> 24) & 0xFF
    guard let overlayView = fixedModal, window != nil else {
      teardownOverlayBackdrop()
      syncFixedScrimTopBand()
      return
    }
    let wantsScrim = backdropAlpha > 0 || (overlayView is BakeModalView) || overlayView.accessibilityViewIsModal
    guard wantsScrim, let hostContainer = overlayHostContainer() else {
      teardownOverlayBackdrop()
      syncFixedScrimTopBand()
      return
    }
    teardownFixedOverlay()
    let (container, scrim) = ensureOverlayBackdropViews()
    let passThrough = (overlayView as? BakeModalView)?.bakePassesPointerThrough == true
    container.attach(to: hostContainer, aboveInlineModalIn: nil)
    container.isHidden = false
    scrim.frame = container.bounds
    scrim.backgroundColor = backdropAlpha > 0 ? bakeColor(backdropArgb) : UIColor.black.withAlphaComponent(0.4)
    scrim.isHidden = true
    container.passesPointerThrough = passThrough
    container.accessibilityViewIsModal = !passThrough

    reconcileLegacySingleHoisted(overlayView, into: container)

    let rawFrame = (overlayView.bakeLayoutFrame.width > 0 || overlayView.bakeLayoutFrame.height > 0)
      ? overlayView.bakeLayoutFrame
      : overlayView.frame
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let inViewport = CGRect(origin: .zero, size: rawFrame.size)
    let rootOrigin = container.convert(viewportView.frame.origin, from: self)
    var hoistedRect = CGRect(
      x: rootOrigin.x + inViewport.origin.x,
      y: rootOrigin.y + inViewport.origin.y,
      width: inViewport.width,
      height: inViewport.height
    )
    let vpH = viewportView.bounds.height > 0 ? viewportView.bounds.height : viewportSize.height
    if vpH > 0 && inViewport.origin.y > 20 && abs((inViewport.origin.y + inViewport.height) - vpH) <= 24.0 {
      hoistedRect = fittedSheetFrame(overlayView, frame: hoistedRect, bottom: container.bounds.maxY)
    }
    overlayView.bakeStickyOffset = .zero
    if let framed = overlayView as? BakeFramedView {
      framed.applyFrame(hoistedRect)
    } else {
      bakeApplyFrame(overlayView, hoistedRect)
    }
    extendModalBackgrounds(in: overlayView, screen: container.bounds.offsetBy(dx: -rootOrigin.x, dy: -rootOrigin.y))
    overlayView.accessibilityViewIsModal = !passThrough
    if container.subviews.last !== overlayView {
      container.bringSubviewToFront(overlayView)
    }
    if container.superview?.subviews.last !== container {
      container.superview?.bringSubviewToFront(container)
    }
  }

  // A height cap can leave actions below the sheet in landscape. Keep its
  // bottom flush with the screen and make room for the actions above the inset.
  private func fittedSheetFrame(_ sheet: UIView, frame: CGRect, bottom: CGFloat) -> CGRect {
    var rect = frame
    rect.size.height = max(rect.height, bottom - frame.minY)
    var contentBottom: CGFloat = 0
    for child in sheet.subviews where !child.isHidden {
      contentBottom = max(contentBottom, child.frame.maxY)
    }
    let needed = contentBottom + max(safeAreaInsets.bottom, 16)
    let grow = min(rect.minY - 24, needed - rect.height)
    if grow > 0.5 {
      rect.origin.y -= grow
      rect.size.height += grow
    }
    return rect
  }

  // Follow viewport-sized wrappers to the authored scrim. Keep the dialog in
  // the layout viewport, extending only the backdrop and a bottom-docked panel.
  private func extendModalBackgrounds(in parent: UIView, screen: CGRect) {
    for case let child as BakeView in parent.subviews {
      let box = child.bakeLayoutFrame
      guard abs(box.maxY - parent.bounds.maxY) < 0.5 else { continue }
      if abs(box.minY) < 0.5 && abs(box.width - parent.bounds.width) < 0.5 {
        if child.subviews.isEmpty {
          child.applyFrame(screen)
        } else {
          extendModalBackgrounds(in: child, screen: screen)
        }
      } else if box.minY > 0, !child.subviews.isEmpty, !child.clipsToBounds {
        child.applyFrame(fittedSheetFrame(child, frame: box, bottom: screen.maxY))
      }
    }
  }
}
#endif
