#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  private func restoreHoistedSheetView(
    _ v: UIView?,
    originalParent: UIView?,
    originalIndex: Int
  ) {
    guard let v else { return }
    // If the view was re-hoisted into a newly active sheet presentation, leave it alone.
    if hoistedSheetView === v { return }
    v.bakeIsHoistedOverlay = false
    v.bakeHoistedOriginOffset = nil
    if let origParent = originalParent, v.superview !== origParent {
      v.removeFromSuperview()
      if doc == nil || host.findNode(for: v) != nil {
        let idx = max(0, min(originalIndex, origParent.subviews.count))
        origParent.insertSubview(v, at: idx)
        let rawFrame = v.bakeLayoutFrame
        if let framed = v as? BakeFramedView {
          framed.applyFrame(rawFrame)
        } else {
          bakeApplyFrame(v, rawFrame)
        }
      }
    }
  }

  private func restoreHoistedSheet() {
    let v = hoistedSheetView
    let origParent = hoistedSheetOriginalParent
    let origIndex = hoistedSheetOriginalIndex
    hoistedSheetView = nil
    hoistedSheetOriginalParent = nil
    hoistedSheetOriginalIndex = 0
    restoreHoistedSheetView(v, originalParent: origParent, originalIndex: origIndex)
  }

  private func completePendingSheetDismiss(
    vc: BakeSheetViewController,
    sheetView: UIView?,
    origParent: UIView?,
    origIndex: Int
  ) {
    if pendingSheetDismiss?.vc === vc {
      pendingSheetDismiss = nil
    }
    if let sheetView, let sv = sheetView.superview, !sv.isDescendant(of: vc.view) {
      return
    }
    sheetView?.isHidden = true
    restoreHoistedSheetView(sheetView, originalParent: origParent, originalIndex: origIndex)
  }

  func applySheetViewportAndCommit(size: CGSize, insets: UIEdgeInsets) {
    guard let doc, size.width > 0, size.height > 0 else { return }
    let changed = !sheetViewportActive
      || BakeRootLayoutLogic.viewportSizeChanged(next: size, previous: lastSheetViewportSize, fitsContent: false)
      || !edgeInsetsEqual(lastSheetSafeInsets, insets)
    guard changed else { return }
    sheetViewportActive = true
    lastSheetViewportSize = size
    lastSheetSafeInsets = insets
    bake_native_doc_set_sheet_viewport(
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
    repaintAfterViewportCommit(doc: doc)
  }

  func clearSheetViewport() {
    guard sheetViewportActive else { return }
    sheetViewportActive = false
    lastSheetViewportSize = .zero
    lastSheetSafeInsets = .zero
    if let doc {
      bake_native_doc_clear_sheet_viewport(doc)
    }
  }

  func teardownOpenSheet(animated: Bool = UIView.areAnimationsEnabled) {
    guard let vc = presentedSheetVC else {
      if !animated, let pending = pendingSheetDismiss {
        pendingSheetDismiss = nil
        restoreHoistedSheetView(
          pending.view,
          originalParent: pending.originalParent,
          originalIndex: pending.originalIndex
        )
      }
      restoreHoistedSheet()
      clearSheetViewport()
      return
    }

    presentedSheetVC = nil
    vc.onUserDismiss = nil
    vc.onViewportChange = nil
    let sheetView = hoistedSheetView
    let origParent = hoistedSheetOriginalParent
    let origIndex = hoistedSheetOriginalIndex
    hoistedSheetView = nil
    hoistedSheetOriginalParent = nil
    hoistedSheetOriginalIndex = 0
    clearSheetViewport()

    if animated && vc.presentingViewController != nil {
      if vc.freezeForDismiss() {
        // Restore the live view right away (hidden until next open) while the native sheet
        // slides down smoothly showing the exact frozen open content.
        sheetView?.isHidden = true
        restoreHoistedSheetView(sheetView, originalParent: origParent, originalIndex: origIndex)
        if !vc.isBeingDismissed {
          vc.dismiss(animated: true)
        }
        return
      }
      pendingSheetDismiss = PendingSheetDismiss(
        vc: vc,
        view: sheetView,
        originalParent: origParent,
        originalIndex: origIndex
      )
      if !vc.isBeingDismissed {
        vc.dismiss(animated: true) { [weak self] in
          self?.completePendingSheetDismiss(
            vc: vc,
            sheetView: sheetView,
            origParent: origParent,
            origIndex: origIndex
          )
        }
      } else if let tc = vc.transitionCoordinator {
        tc.animate(alongsideTransition: nil) { [weak self] _ in
          self?.completePendingSheetDismiss(
            vc: vc,
            sheetView: sheetView,
            origParent: origParent,
            origIndex: origIndex
          )
        }
      } else {
        completePendingSheetDismiss(
          vc: vc,
          sheetView: sheetView,
          origParent: origParent,
          origIndex: origIndex
        )
      }
    } else {
      sheetView?.isHidden = true
      restoreHoistedSheetView(sheetView, originalParent: origParent, originalIndex: origIndex)
      if vc.presentingViewController != nil && !vc.isBeingDismissed {
        vc.dismiss(animated: false)
      }
    }
  }

  func currentSheetController() -> BakeSheetViewController {
    if let presentedSheetVC { return presentedSheetVC }
    let vc = BakeSheetViewController()
    observeActivePress(in: vc.view, surface: .sheet)
    vc.onViewportChange = { [weak self, weak vc] size, insets in
      guard let self, let vc, self.presentedSheetVC === vc else { return }
      let targetH = self.window?.bounds.height ?? size.height
      // Pass the sheet's own safe-area insets (never the window's status-bar inset).
      self.applySheetViewportAndCommit(size: CGSize(width: size.width, height: targetH), insets: insets)
      if let sheetView = self.hoistedSheetView {
        let updatedFrame = (sheetView.bakeLayoutFrame.width > 0 || sheetView.bakeLayoutFrame.height > 0)
          ? sheetView.bakeLayoutFrame
          : sheetView.frame
        vc.attach(view: sheetView, frame: updatedFrame)
      }
    }
    vc.onUserDismiss = { [weak self, weak vc] in
      guard let self, let vc, self.presentedSheetVC === vc else { return }
      let sheetView = self.hoistedSheetView
      sheetView?.isHidden = true
      self.presentedSheetVC = nil
      vc.onViewportChange = nil
      self.restoreHoistedSheet()
      self.clearSheetViewport()
      if let sheetView, let node = self.host.findNode(for: sheetView) {
        self.host.onDispatchEvent?(node, "dismiss", 0, nil)
      }
      self.schedulePostCommitChromeSync()
    }
    presentedSheetVC = vc
    return vc
  }

  /// Fixed modals belong to the page overlay, not a draggable UIKit sheet.
  @discardableResult
  func syncOpenSheet(doc: OpaquePointer) -> UIView? {
    guard let sheetPtr = bake_native_doc_open_sheet_view(doc), window != nil else {
      teardownOpenSheet(animated: UIView.areAnimationsEnabled)
      return nil
    }
    let sheetView = Unmanaged<UIView>.fromOpaque(sheetPtr).takeUnretainedValue()
    if sheetView.bakeIsFixedPosition {
      teardownOpenSheet(animated: false)
      return sheetView
    }
    sheetView.isHidden = false

    let sheetVC = currentSheetController()
    sheetVC.loadViewIfNeeded()
    if let win = window, win.bounds.width > 0, win.bounds.height > 0 {
      let sheetW = sheetVC.view.bounds.width > 0 ? sheetVC.view.bounds.width : win.bounds.width
      let resolvedInsets = BakeRootLayoutLogic.sheetSafeAreaInsets(
        isAttachedToWindow: sheetVC.view.window != nil,
        sheetSafeInsets: sheetVC.view.safeAreaInsets.bakeRootInsets,
        windowSafeInsets: win.safeAreaInsets.bakeRootInsets
      )
      applySheetViewportAndCommit(
        size: CGSize(width: sheetW, height: win.bounds.height),
        insets: UIEdgeInsets(
          top: resolvedInsets.top,
          left: resolvedInsets.left,
          bottom: resolvedInsets.bottom,
          right: resolvedInsets.right
        )
      )
    }
    let rawFrame = (sheetView.bakeLayoutFrame.width > 0 || sheetView.bakeLayoutFrame.height > 0)
      ? sheetView.bakeLayoutFrame
      : sheetView.frame

    if hoistedSheetView !== sheetView {
      restoreHoistedSheet()
      if let pending = pendingSheetDismiss, pending.view === sheetView {
        hoistedSheetOriginalParent = pending.originalParent
        hoistedSheetOriginalIndex = pending.originalIndex
        pendingSheetDismiss = nil
      } else {
        hoistedSheetOriginalParent = sheetView.superview
        hoistedSheetOriginalIndex = sheetView.superview?.subviews.firstIndex(of: sheetView) ?? 0
      }
      hoistedSheetView = sheetView
      sheetView.bakeIsHoistedOverlay = true
    }

    sheetVC.attach(view: sheetView, frame: rawFrame)

    if sheetVC.presentingViewController == nil && !sheetVC.isBeingPresented,
       let topVC = BakeResourceLoader.topViewController(from: self),
       topVC !== sheetVC
    {
      if topVC.isBeingDismissed {
        if let tc = topVC.transitionCoordinator {
          tc.animate(alongsideTransition: nil) { [weak self, weak sheetVC] _ in
            guard let self, let sheetVC, self.presentedSheetVC === sheetVC,
                  sheetVC.presentingViewController == nil, !sheetVC.isBeingPresented,
                  let nextTop = BakeResourceLoader.topViewController(from: self),
                  nextTop !== sheetVC, !nextTop.isBeingDismissed else { return }
            nextTop.present(sheetVC, animated: UIView.areAnimationsEnabled)
          }
        }
      } else {
        topVC.present(sheetVC, animated: UIView.areAnimationsEnabled)
      }
    }
    return nil
  }
}
#endif
