package com.bakenative

import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout

internal class SheetOverlayState {
    var dialog: Dialog? = null
    var container: FrameLayout? = null
    var hoistedView: View? = null
    var hoistedOrigParent: ViewGroup? = null
    var hoistedOrigIndex: Int = -1
    var hoistedOrigTx: Float = 0f
    var hoistedOrigTy: Float = 0f
    var programmaticDismiss: Boolean = false
    var lastVpW: Float = 0f
    var lastVpH: Float = 0f
    var lastInsetTop: Float = 0f
    var lastInsetRight: Float = 0f
    var lastInsetBottom: Float = 0f
    var lastInsetLeft: Float = 0f
}

internal fun BakeNativeRootView.updateSheetViewport(
    wPx: Int,
    hPx: Int,
    insets: WindowInsets?,
    forceSyncCommit: Boolean = false,
): Boolean {
    if (wPx <= 0 || hPx <= 0) return false
    val attached = sheetState.container?.isAttachedToWindow == true
    val wDp = wPx.toFloat() / density
    val hDp = hPx.toFloat() / density
    val insPx = when {
        insets != null -> extractSafeAreaInsetsPx(insets)
        else -> hostActivity()?.window?.decorView?.rootWindowInsets?.let(::extractSafeAreaInsetsPx)
            ?: intArrayOf(windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx)
    }
    // Before the sheet has a window the insets are the Activity's. A sheet starts below the status
    // bar; one that reaches it gets its own top inset when it attaches.
    val topDp = if (attached) insPx[0].toFloat() / density else 0f
    val rightDp = insPx[1].toFloat() / density
    val bottomDp = insPx[2].toFloat() / density
    val leftDp = insPx[3].toFloat() / density
    if (wDp == sheetState.lastVpW && hDp == sheetState.lastVpH &&
        topDp == sheetState.lastInsetTop && rightDp == sheetState.lastInsetRight &&
        bottomDp == sheetState.lastInsetBottom && leftDp == sheetState.lastInsetLeft
    ) {
        return false
    }
    sheetState.lastVpW = wDp
    sheetState.lastVpH = hDp
    sheetState.lastInsetTop = topDp
    sheetState.lastInsetRight = rightDp
    sheetState.lastInsetBottom = bottomDp
    sheetState.lastInsetLeft = leftDp
    devState.onSheetViewportCommitForTest?.invoke(wDp, hDp)
    val h = nativeHandle
    if (h == 0L) return true
    jniSetSheetViewport(h, wDp, hDp, topDp, rightDp, bottomDp, leftDp)
    if (viewportWDp > 0f && viewportHDp > 0f) {
        val commit = {
            val cur = nativeHandle
            if (cur != 0L && viewportWDp > 0f && viewportHDp > 0f) {
                jniCommit(cur, viewportWDp, viewportHDp, density)
                onAfterNativeMutation()
            }
        }
        if (modalState.syncing && !forceSyncCommit) {
            post { commit() }
        } else {
            commit()
        }
    }
    return true
}

internal fun BakeNativeRootView.clearSheetViewportState(clearNativeViewport: Boolean) {
    sheetState.lastVpW = 0f
    sheetState.lastVpH = 0f
    sheetState.lastInsetTop = 0f
    sheetState.lastInsetRight = 0f
    sheetState.lastInsetBottom = 0f
    sheetState.lastInsetLeft = 0f
    if (clearNativeViewport) {
        val h = nativeHandle
        if (h != 0L) {
            jniClearSheetViewport(h)
        }
    }
}

private fun BakeNativeRootView.restoreHoistedSheetView(): View? {
    if (activePress.owns(BakePressSurface.SHEET)) activePress.clear()
    val sheetView = sheetState.hoistedView
    val container = sheetState.container
    val origParent = sheetState.hoistedOrigParent
    val origIndex = sheetState.hoistedOrigIndex
    val origTx = sheetState.hoistedOrigTx
    val origTy = sheetState.hoistedOrigTy
    sheetState.hoistedView = null
    sheetState.hoistedOrigParent = null
    sheetState.hoistedOrigIndex = -1
    if (sheetView != null && container != null && sheetView.parent === container) {
        container.removeView(sheetView)
        sheetView.translationX = origTx
        sheetView.translationY = origTy
        if (origParent != null && sheetView.parent == null) {
            val safeIdx = origIndex.coerceIn(0, origParent.childCount)
            origParent.addView(sheetView, safeIdx)
            (sheetView as? BakeView)?.reapplyLastFrame()
        }
    }
    return sheetView
}

internal fun BakeNativeRootView.presentOrUpdateSheetDialog(sheetView: View) {
    (sheetView as? BakeModalView)?.lightDismissEnabled = false
    val act = hostActivity()
    if (act == null || act.isFinishing || act.isDestroyed) {
        return
    }
    val decor = act.window?.decorView
    // Use the sheet container's known measured width once laid out (matching iOS) so tablet
    // sheets narrower than decorView never oscillate between decor width and container width.
    val sheetW = sheetState.container?.width?.takeIf { it > 0 }
        ?: decor?.width?.takeIf { it > 0 }
        ?: width
    val winH = decor?.height?.takeIf { it > 0 } ?: height
    val sheetInsets = sheetState.container?.rootWindowInsets ?: decor?.rootWindowInsets
    if (sheetW > 0 && winH > 0) {
        updateSheetViewport(sheetW, winH, sheetInsets, forceSyncCommit = true)
    }
    // WindowManager moves a floating bottom window above the IME even
    // with ADJUST_NOTHING. Give window-sized sheets a stable layout viewport.
    val fillsPage = winH > 0 && sheetView is BakeView && sheetView.frameHeightPx() >= winH
    val previous = sheetState.dialog?.window
    if (previous != null && previous.isFloating == fillsPage) {
        dismissSheetDialog(notifyJs = false, clearNativeViewport = false)
    }
    var dlg = sheetState.dialog
    var container = sheetState.container
    if (dlg == null || !dlg.isShowing || container == null) {
        val newContainer = object : FrameLayout(act) {
            override fun dispatchTouchEvent(ev: MotionEvent): Boolean =
                activePress.dispatchPress(ev, BakePressSurface.SHEET, 0f, 0f, resources.displayMetrics.density) {
                    super.dispatchTouchEvent(ev)
                }

            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val w = MeasureSpec.getSize(widthMeasureSpec)
                val sv = sheetState.hoistedView
                val desiredH = when (sv) {
                    is BakeView -> sv.frameHeightPx()
                    else -> sv?.measuredHeight ?: 0
                }.coerceAtLeast(1)
                val maxH = MeasureSpec.getSize(heightMeasureSpec)
                val h = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED || maxH <= 0) {
                    desiredH
                } else {
                    desiredH.coerceAtMost(maxH)
                }
                setMeasuredDimension(w, h)
            }

            override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
                val sv = sheetState.hoistedView ?: return
                val w = right - left
                val h = bottom - top
                sv.layout(0, 0, w, h)
            }
        }.apply {
            clipChildren = false
            clipToPadding = false
            var lastSheetInsets: WindowInsets? = null
            if (Build.VERSION.SDK_INT >= 30) {
                setWindowInsetsAnimationCallback(createImeWindowInsetsAnimationCallback())
            }
            setOnApplyWindowInsetsListener { v, insets ->
                lastSheetInsets = insets
                val wPx = v.width.takeIf { it > 0 } ?: decor?.width?.takeIf { it > 0 } ?: this@presentOrUpdateSheetDialog.width
                val hPx = decor?.height?.takeIf { it > 0 } ?: this@presentOrUpdateSheetDialog.height
                updateSheetViewport(wPx, hPx, insets)
                applyImeWindowInsets(insets)
                insets
            }
            addOnLayoutChangeListener { v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
                val hPx = decor?.height?.takeIf { it > 0 } ?: this@presentOrUpdateSheetDialog.height
                updateSheetViewport(v.width, hPx, v.rootWindowInsets ?: lastSheetInsets)
                if (left != oldLeft || top != oldTop || right != oldRight || bottom != oldBottom) {
                    invalidateBackdropBlurs()
                }
            }
        }
        val theme = if (fillsPage) android.R.style.Theme_Translucent_NoTitleBar else 0
        val newDialog = BakeInputDialog(act, theme, this).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            setContentView(newContainer, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM,
            ))
            setCancelable(true)
            setCanceledOnTouchOutside(true)
            setOnDismissListener {
                val wasProgrammatic = sheetState.programmaticDismiss
                val dismissedView = restoreHoistedSheetView()
                if (sheetState.dialog === this) {
                    sheetState.dialog = null
                    sheetState.container = null
                    clearSheetViewportState(clearNativeViewport = true)
                    reconcileImeAfterModalDismiss()
                }
                if (!wasProgrammatic && dismissedView != null) {
                    host.dispatchDialogDismissForView(dismissedView)
                }
            }
            window?.let { win ->
                win.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                win.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
                win.setGravity(Gravity.BOTTOM)
                win.setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    if (fillsPage) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT,
                )
                win.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            }
        }
        sheetState.dialog = newDialog
        sheetState.container = newContainer
        dlg = newDialog
        container = newContainer
    }
    if (sheetState.hoistedView !== sheetView) {
        restoreHoistedSheetView()
        val prevParent = sheetView.parent as? ViewGroup
        val prevIdx = prevParent?.indexOfChild(sheetView) ?: -1
        prevParent?.removeView(sheetView)
        sheetState.hoistedView = sheetView
        sheetState.hoistedOrigParent = prevParent
        sheetState.hoistedOrigIndex = prevIdx
        sheetState.hoistedOrigTx = sheetView.translationX
        sheetState.hoistedOrigTy = sheetView.translationY
        sheetView.translationX = 0f
        sheetView.translationY = 0f
        container.addView(sheetView)
    }
    if (!dlg.isShowing) dlg.show()
    container.requestLayout()
}

internal fun BakeNativeRootView.dismissSheetDialog(
    notifyJs: Boolean,
    clearNativeViewport: Boolean = true,
) {
    val dlg = sheetState.dialog
    if (dlg == null) {
        val v = restoreHoistedSheetView()
        sheetState.container = null
        if (clearNativeViewport) {
            clearSheetViewportState(clearNativeViewport = true)
        }
        if (notifyJs && v != null) host.dispatchDialogDismissForView(v)
        return
    }
    val prevFlag = sheetState.programmaticDismiss
    sheetState.programmaticDismiss = !notifyJs
    try {
        val v = restoreHoistedSheetView()
        sheetState.dialog = null
        sheetState.container = null
        runCatching { if (dlg.isShowing) dlg.dismiss() }
        if (clearNativeViewport) {
            clearSheetViewportState(clearNativeViewport = true)
        }
        reconcileImeAfterModalDismiss()
        if (notifyJs && v != null) host.dispatchDialogDismissForView(v)
    } finally {
        sheetState.programmaticDismiss = prevFlag
    }
}
