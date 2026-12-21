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

  private func restoreHoistedOverlay() {
    guard let v = hoistedOverlayView else {
      hoistedOverlayOriginalParent = nil
      return
    }
    v.bakeIsHoistedOverlay = false
    v.accessibilityViewIsModal = hoistedOverlayPrevA11yModal
    if v.superview === overlayContainerView {
      v.removeFromSuperview()
      if let origParent = hoistedOverlayOriginalParent {
        let idx = max(0, min(hoistedOverlayOriginalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
      }
      let rawFrame = v.bakeLayoutFrame
      if let framed = v as? BakeFramedView {
        framed.applyFrame(rawFrame)
      } else {
        bakeApplyFrame(v, rawFrame)
      }
    }
    hoistedOverlayView = nil
    hoistedOverlayOriginalParent = nil
    hoistedOverlayOriginalIndex = 0
    hoistedOverlayPrevA11yModal = false
  }

  func teardownOverlayBackdrop() {
    restoreHoistedOverlay()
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
    guard let modalView = hoistedModalView else { return }
    let rawFrame = (modalView.bakeLayoutFrame.width > 0 || modalView.bakeLayoutFrame.height > 0)
      ? modalView.bakeLayoutFrame
      : modalView.frame
    // With a modal viewport the core already emits window coordinates. Keep forwarding
    // later frame changes through the same host path, including keyboard resizes.
    modalView.bakeHoistedOriginOffset = .zero
    modalView.bakeStickyOffset = .zero
    host.applyFrame(modalView, rawFrame)
  }

  private func restoreHoistedModal() {
    guard let v = hoistedModalView else {
      hoistedModalOriginalParent = nil
      return
    }
    v.bakeIsHoistedOverlay = false
    v.bakeHoistedOriginOffset = nil
    v.accessibilityViewIsModal = hoistedModalPrevA11yModal
    if let vc = presentedModalVC, v.superview === vc.view {
      v.removeFromSuperview()
      if let origParent = hoistedModalOriginalParent {
        let idx = max(0, min(hoistedModalOriginalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
      }
      let rawFrame = v.bakeLayoutFrame
      if let framed = v as? BakeFramedView {
        framed.applyFrame(rawFrame)
      } else {
        bakeApplyFrame(v, rawFrame)
      }
    }
    hoistedModalView = nil
    hoistedModalOriginalParent = nil
    hoistedModalOriginalIndex = 0
    hoistedModalPrevA11yModal = false
  }

  func teardownModalOverlay() {
    restoreHoistedModal()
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

  func syncOverlayBackdrop() {
    guard !fitsContent, let doc else { return }

    // 1. Full-screen presentation for Modal.
    let hasModal = bake_native_doc_has_modal(doc) != 0
    if hasModal, let modalPtr = bake_native_doc_top_modal_view(doc), window != nil {
      if bake_native_doc_open_sheet_view(doc) == nil {
        teardownOpenSheet(animated: false)
      }
      teardownFixedOverlay()

      let modalView = Unmanaged<UIView>.fromOpaque(modalPtr).takeUnretainedValue()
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
      }

      let backdropArgb = bake_native_doc_overlay_backdrop_argb(doc)
      modalVC.scrimView.backgroundColor = bakeColor(backdropArgb)
      modalVC.scrimView.isHidden = false

      if hoistedModalView !== modalView {
        restoreHoistedModal()
        hoistedModalOriginalParent = modalView.superview
        hoistedModalOriginalIndex = modalView.superview?.subviews.firstIndex(of: modalView) ?? 0
        hoistedModalPrevA11yModal = modalView.accessibilityViewIsModal
        hoistedModalView = modalView
        modalView.bakeIsHoistedOverlay = true
        modalView.removeFromSuperview()
        modalVC.view.addSubview(modalView)
      } else if modalView.superview !== modalVC.view {
        modalView.removeFromSuperview()
        modalVC.view.addSubview(modalView)
      }

      applyHoistedModalFrame()
      modalView.accessibilityViewIsModal = true
      modalVC.view.bringSubviewToFront(modalView)

      if modalVC.presentingViewController == nil && !modalVC.isBeingPresented,
         let topVC = BakeResourceLoader.topViewController(from: self),
         topVC !== modalVC,
         !topVC.isBeingDismissed
      {
        topVC.present(modalVC, animated: false)
      }
    } else {
      teardownModalOverlay()
    }

    // 2. Content-sized presentation for BottomSheet.
    let fixedModal = hasModal ? nil : syncOpenSheet(doc: doc)

    // 3. Pass-through Overlay above the current presentation.
    let topPtr = bake_native_doc_top_overlay_view(doc)
    let topIsModal = bake_native_doc_top_overlay_is_modal(doc) != 0
    if topIsModal {
      teardownOverlayBackdrop()
      return
    }
    let backdropArgb = bake_native_doc_overlay_backdrop_argb(doc)
    let backdropAlpha = (backdropArgb >> 24) & 0xFF

    let overlay = topPtr.map { Unmanaged<UIView>.fromOpaque($0).takeUnretainedValue() } ?? fixedModal
    guard let overlayView = overlay, window != nil else {
      teardownOverlayBackdrop()
      if !hasModal {
        syncFixedScrimTopBand()
      }
      return
    }

    let wantsScrim = backdropAlpha > 0 || (overlayView is BakeModalView) || overlayView.accessibilityViewIsModal
    let hostContainer: UIView? = presentedModalVC?.view ?? overlayHostContainer()
    guard wantsScrim, let hostContainer else {
      teardownOverlayBackdrop()
      if !hasModal {
        syncFixedScrimTopBand()
      }
      return
    }

    teardownFixedOverlay()

    let (container, scrim) = ensureOverlayBackdropViews()
    if container.superview !== hostContainer {
      hostContainer.addSubview(container)
    }
    container.frame = hostContainer.bounds
    container.isHidden = false
    scrim.frame = container.bounds
    scrim.backgroundColor = backdropAlpha > 0 ? bakeColor(backdropArgb) : UIColor.black.withAlphaComponent(0.4)
    // A floating overlay keeps its interactive children without shielding the layer below.
    let passThrough = (overlayView as? BakeModalView)?.bakePassesPointerThrough == true
    scrim.isHidden = passThrough || overlayView === fixedModal
    container.passesPointerThrough = passThrough
    container.accessibilityViewIsModal = !passThrough
    container.isolateModalBranch(containing: hasModal && passThrough ? self : nil)

    if hoistedOverlayView !== overlayView {
      restoreHoistedOverlay()
      hoistedOverlayOriginalParent = overlayView.superview
      hoistedOverlayOriginalIndex = overlayView.superview?.subviews.firstIndex(of: overlayView) ?? 0
      hoistedOverlayPrevA11yModal = overlayView.accessibilityViewIsModal
      hoistedOverlayView = overlayView
      overlayView.bakeIsHoistedOverlay = true
      overlayView.removeFromSuperview()
      container.addSubview(overlayView)
    } else if overlayView.superview !== container {
      overlayView.removeFromSuperview()
      container.addSubview(overlayView)
    }

    let rawFrame = (overlayView.bakeLayoutFrame.width > 0 || overlayView.bakeLayoutFrame.height > 0)
      ? overlayView.bakeLayoutFrame
      : overlayView.frame
    let viewportView: UIView = usesPageScrollView ? pageScrollView : pageContentView
    let inViewport: CGRect
    if overlayView === fixedModal {
      inViewport = CGRect(origin: .zero, size: rawFrame.size)
    } else if let origParent = hoistedOverlayOriginalParent, origParent.isDescendant(of: pageContentView) {
      let refContainer: UIView = usesPageScrollView ? pageScrollView : pageContentView
      inViewport = refContainer.convert(rawFrame, from: origParent)
    } else {
      inViewport = rawFrame
    }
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
    if overlayView === fixedModal {
      extendModalBackgrounds(in: overlayView, screen: container.bounds.offsetBy(dx: -rootOrigin.x, dy: -rootOrigin.y))
    }
    overlayView.accessibilityViewIsModal = !passThrough
    container.bringSubviewToFront(overlayView)
    hostContainer.bringSubviewToFront(container)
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
