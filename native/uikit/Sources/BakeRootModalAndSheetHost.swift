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

  /// Escape and VoiceOver escape go to the active layer, then BackHandler.
  @discardableResult
  func dispatchCloseRequest() -> Bool {
    guard let rt = runtime else { return false }
    let flags = "closerequest".withCString { tPtr in
      bake_jsi_dispatch_event(rt, nil, tPtr, 0, nil)
    }
    updateMotionLink()
    schedulePostCommitChromeSync()
    return flags != 0
  }

  private struct ResolvedOverlayEntry {
    let view: UIView
    let rect: CGRect
    let isModal: Bool
    let explicit: Bool
    let trapFocus: Bool
  }

  private func collectActiveOverlays(doc: OpaquePointer) -> [ResolvedOverlayEntry] {
    let count = bake_native_doc_overlay_count(doc)
    guard count > 0 else { return [] }
    var entries: [ResolvedOverlayEntry] = []
    entries.reserveCapacity(Int(count))
    for i in 0..<count {
      var raw = bake_overlay_entry()
      guard bake_native_doc_overlay_at(doc, i, &raw) != 0, let ptr = raw.view else { continue }
      let view = Unmanaged<UIView>.fromOpaque(ptr).takeUnretainedValue()
      entries.append(ResolvedOverlayEntry(
        view: view,
        rect: CGRect(
          x: CGFloat(raw.x),
          y: CGFloat(raw.y),
          width: CGFloat(raw.width),
          height: CGFloat(raw.height)
        ),
        isModal: raw.is_modal != 0,
        explicit: raw.explicit_layer != 0,
        trapFocus: raw.trap_focus != 0
      ))
    }
    return entries
  }

  private func restoreHoistedRecord(_ rec: HoistedOverlayRecord, from container: UIView?) {
    guard let v = rec.view else { return }
    v.bakeIsHoistedOverlay = false
    v.bakeHoistedOriginOffset = nil
    v.accessibilityViewIsModal = rec.prevA11yModal
    v.accessibilityElementsHidden = rec.prevA11yElementsHidden
    if let container, v.superview === container {
      v.removeFromSuperview()
      if let origParent = rec.originalParent {
        let idx = max(0, min(rec.originalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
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
    let existing = records
    records.removeAll()
    for rec in existing.reversed() {
      restoreHoistedRecord(rec, from: container)
    }
  }

  private func reconcileHoisted(
    desired: [UIView],
    into container: UIView,
    records: inout [HoistedOverlayRecord]
  ) {
    let desiredIds = Set(desired.map(ObjectIdentifier.init))
    var retainedById: [ObjectIdentifier: HoistedOverlayRecord] = [:]
    for rec in records {
      guard let v = rec.view else { continue }
      let id = ObjectIdentifier(v)
      if desiredIds.contains(id) {
        retainedById[id] = rec
      } else {
        restoreHoistedRecord(rec, from: container)
      }
    }
    var next: [HoistedOverlayRecord] = []
    next.reserveCapacity(desired.count)
    for v in desired {
      let id = ObjectIdentifier(v)
      let rec = retainedById[id] ?? HoistedOverlayRecord(
        view: v,
        originalParent: v.superview,
        originalIndex: v.superview?.subviews.firstIndex(of: v) ?? 0,
        prevA11yModal: v.accessibilityViewIsModal,
        prevA11yElementsHidden: v.accessibilityElementsHidden
      )
      v.bakeIsHoistedOverlay = true
      if v.superview !== container {
        v.removeFromSuperview()
        container.addSubview(v)
      }
      container.bringSubviewToFront(v)
      next.append(rec)
    }
    records = next
  }

  func teardownOverlayBackdrop() {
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
    bake_native_doc_set_modal_viewport(
      doc,
      Float(size.width),
      Float(size.height),
      Float(insets.top),
      Float(insets.right),
      Float(insets.bottom),
      Float(insets.left)
    )
    var stats = bake_commit_stats()
    bake_native_doc_commit_current(doc, &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    applyHoistedModalFrame()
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

  func teardownModalOverlay() {
    restoreAllHoisted(&hoistedModals, from: presentedModalVC?.view)
    if modalViewportActive {
      modalViewportActive = false
      lastModalViewportSize = .zero
      lastModalSafeInsets = .zero
      if let doc {
        bake_native_doc_clear_modal_viewport(doc)
      }
    }
    if let vc = presentedModalVC {
      presentedModalVC = nil
      vc.onViewportChange = nil
      vc.onEscapeKey = nil
      if vc.presentingViewController != nil && !vc.isBeingDismissed {
        vc.dismiss(animated: false)
      }
    }
  }

  private func applyOverlayEntryFrame(
    _ entry: ResolvedOverlayEntry,
    in container: UIView,
    viewportView: UIView,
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
    entry.view.bakeHoistedOriginOffset = nil
    entry.view.bakeStickyOffset = .zero
    if let framed = entry.view as? BakeFramedView {
      framed.applyFrame(hoistedRect)
    } else {
      bakeApplyFrame(entry.view, hoistedRect)
    }
  }

  func syncOverlayBackdrop() {
    guard !fitsContent, let doc else { return }

    let activeOverlays = collectActiveOverlays(doc: doc)
    if activeOverlays.isEmpty {
      teardownModalOverlay()
      syncLegacyFixedOverlayOrScrim(doc: doc)
      return
    }

    let hasModal = bake_native_doc_has_modal(doc) != 0
    let useModalVC = hasModal && bake_native_doc_top_modal_view(doc) != nil && window != nil
    let firstModalIdx = activeOverlays.firstIndex(where: { $0.isModal }) ?? activeOverlays.count
    let overlayEntries = useModalVC ? Array(activeOverlays[..<firstModalIdx]) : activeOverlays
    var modalEntries = useModalVC ? Array(activeOverlays[firstModalIdx...]) : []

    if !useModalVC {
      // Restore views leaving modalVC to their DOM parents before overlayContainerView adopts them.
      teardownModalOverlay()
    } else {
      if bake_native_doc_open_sheet_view(doc) == nil {
        teardownOpenSheet(animated: false)
      }
      teardownFixedOverlay()
    }

    // 1. Page-level hoisted overlays (all entries below the first blocking modal, or the full
    //    ordered stack when a floating layer sits above a modal).
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let vpH = viewportView.bounds.height > 0 ? viewportView.bounds.height : viewportSize.height
    let backdropArgb = bake_native_doc_overlay_backdrop_argb(doc)
    let backdropAlpha = (backdropArgb >> 24) & 0xFF

    if !overlayEntries.isEmpty, window != nil, let hostContainer = overlayHostContainer() {
      teardownFixedOverlay()
      let (container, scrim) = ensureOverlayBackdropViews()
      let anyBlocking = overlayEntries.contains(where: { $0.isModal })
      let allPassThrough = !anyBlocking
      let allExplicit = overlayEntries.allSatisfy { $0.explicit }
      let inlineRoot = hasModal && !useModalVC ? self : nil
      container.attach(to: hostContainer, aboveInlineModalIn: inlineRoot)
      container.isHidden = false
      scrim.frame = container.bounds
      scrim.backgroundColor = backdropAlpha > 0 ? bakeColor(backdropArgb) : UIColor.black.withAlphaComponent(0.4)
      scrim.isHidden = allPassThrough || (backdropAlpha == 0 && allExplicit)
      container.passesPointerThrough = allPassThrough

      reconcileHoisted(desired: overlayEntries.map(\.view), into: container, records: &hoistedOverlays)

      let rootOrigin = container.convert(viewportView.frame.origin, from: self)
      let topTrapIdx = overlayEntries.lastIndex(where: { $0.trapFocus })
      container.accessibilityViewIsModal = (topTrapIdx != nil)
      for (i, entry) in overlayEntries.enumerated() {
        applyOverlayEntryFrame(entry, in: container, viewportView: viewportView, rootOrigin: rootOrigin, vpH: vpH)
        if let topTrapIdx {
          entry.view.accessibilityElementsHidden = (i < topTrapIdx)
          entry.view.accessibilityViewIsModal = (i == topTrapIdx && topTrapIdx == overlayEntries.count - 1)
        } else {
          entry.view.accessibilityElementsHidden = false
          entry.view.accessibilityViewIsModal = false
        }
      }
      container.superview?.bringSubviewToFront(container)
    } else {
      teardownOverlayBackdrop()
    }

    // 2. Full-screen modal presentation: hoist from the first blocking modal through the top
    //    of the stack in exact core order.
    if useModalVC, !modalEntries.isEmpty {
      let modalVC = presentedModalVC ?? {
        let vc = BakeModalViewController()
        vc.onViewportChange = { [weak self] size, insets in
          self?.applyModalViewportAndCommit(size: size, insets: insets)
        }
        vc.onEscapeKey = { [weak self] in
          self?.dispatchCloseRequest()
        }
        presentedModalVC = vc
        observeActivePress(in: vc.view, surface: .modal)
        return vc
      }()
      modalVC.loadViewIfNeeded()
      let targetStyle: UIUserInterfaceStyle =
        lastSystemBarIsDark == true ? .dark : traitCollection.userInterfaceStyle
      if modalVC.overrideUserInterfaceStyle != targetStyle {
        modalVC.overrideUserInterfaceStyle = targetStyle
        modalVC.setNeedsStatusBarAppearanceUpdate()
      }

      if let win = window, win.bounds.width > 0, win.bounds.height > 0 {
        let refSize = modalVC.view.bounds.width > 0 ? modalVC.view.bounds.size : win.bounds.size
        let refInsets = modalVC.view.window != nil ? modalVC.view.safeAreaInsets : win.safeAreaInsets
        applyModalViewportAndCommit(size: refSize, insets: refInsets)
        let refreshed = collectActiveOverlays(doc: doc)
        let refreshedStart = refreshed.firstIndex(where: { $0.isModal }) ?? refreshed.count
        if refreshedStart < refreshed.count {
          modalEntries = Array(refreshed[refreshedStart...])
        }
      }

      modalVC.scrimView.backgroundColor = bakeColor(backdropArgb)
      modalVC.scrimView.isHidden = false

      reconcileHoisted(desired: modalEntries.map(\.view), into: modalVC.view, records: &hoistedModals)

      let modalRootOrigin = modalVC.view.convert(viewportView.frame.origin, from: self)
      let topTrapIdx = modalEntries.lastIndex(where: { $0.trapFocus || $0.isModal })
      for (i, entry) in modalEntries.enumerated() {
        if entry.isModal {
          let targetFrame = (entry.rect.width > 0 || entry.rect.height > 0)
            ? entry.rect
            : ((entry.view.bakeLayoutFrame.width > 0 || entry.view.bakeLayoutFrame.height > 0)
              ? entry.view.bakeLayoutFrame
              : entry.view.frame)
          entry.view.bakeHoistedOriginOffset = .zero
          entry.view.bakeStickyOffset = .zero
          host.applyFrame(entry.view, targetFrame)
        } else {
          applyOverlayEntryFrame(entry, in: modalVC.view, viewportView: viewportView, rootOrigin: modalRootOrigin, vpH: vpH)
        }
        if let topTrapIdx {
          entry.view.accessibilityElementsHidden = (i < topTrapIdx)
          entry.view.accessibilityViewIsModal = (i == topTrapIdx && topTrapIdx == modalEntries.count - 1)
        } else {
          entry.view.accessibilityElementsHidden = false
          entry.view.accessibilityViewIsModal = false
        }
      }

      if modalVC.presentingViewController == nil && !modalVC.isBeingPresented,
         let topVC = BakeResourceLoader.topViewController(from: self),
         topVC !== modalVC,
         !topVC.isBeingDismissed
      {
        topVC.present(modalVC, animated: false)
      }
    }
  }

  private func syncLegacyFixedOverlayOrScrim(doc: OpaquePointer) {
    let fixedModal = syncOpenSheet(doc: doc)
    let backdropArgb = bake_native_doc_overlay_backdrop_argb(doc)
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

    reconcileHoisted(desired: [overlayView], into: container, records: &hoistedOverlays)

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
    container.bringSubviewToFront(overlayView)
    container.superview?.bringSubviewToFront(container)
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
