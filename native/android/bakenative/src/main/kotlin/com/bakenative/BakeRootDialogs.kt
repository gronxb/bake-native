package com.bakenative

import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout

private open class BakeInputDialog(
    activity: android.app.Activity,
    theme: Int,
    private val root: BakeNativeRootView,
) : Dialog(activity, theme) {
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        val decor = window?.decorView ?: return super.dispatchTouchEvent(ev)
        return root.dispatchEditingTouch(decor, ev) { super.dispatchTouchEvent(ev) }
    }
}

internal class ModalOverlayState {
    var dialog: Dialog? = null
    var container: ViewGroup? = null
    var backdropView: View? = null
    val hoistedModals = mutableListOf<HoistedAndroidOverlay>()
    val hoistedView: View? get() = hoistedModals.lastOrNull()?.view
    var inlineContainer: BakeInlineOverlayContainer? = null
    val hoistedInlineOverlays = mutableListOf<HoistedAndroidOverlay>()
    val metaScratch = FloatArray(7)
    var lastVpW: Float = 0f
    var lastVpH: Float = 0f
    var lastInsetTop: Float = 0f
    var lastInsetRight: Float = 0f
    var lastInsetBottom: Float = 0f
    var lastInsetLeft: Float = 0f
    var syncing: Boolean = false
}

/**
 * Full-screen host container for modal `<dialog>` windows. Extends [BakeView] so children
 * overflowing outside the hoisted modals' frames receive touches before falling through to
 * [backdrop], while measuring to the dialog window's `MATCH_PARENT` bounds.
 */
internal class BakeModalDialogContainer(
    context: android.content.Context,
    private val backdrop: View,
    private val hoistedEntries: List<HoistedAndroidOverlay>,
    private val activePress: BakeActivePress? = null,
    private val singleViewFallback: (() -> View?)? = null,
) : BakeView(context) {
    constructor(
        context: android.content.Context,
        backdrop: View,
        hoistedViewProvider: () -> View?,
        activePress: BakeActivePress? = null,
    ) : this(
        context = context,
        backdrop = backdrop,
        hoistedEntries = emptyList(),
        activePress = activePress,
        singleViewFallback = hoistedViewProvider,
    )

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        val press = activePress ?: return super.dispatchTouchEvent(ev)
        val dialog = hoistedEntries.lastOrNull { it.isModal }?.view
            ?: hoistedEntries.lastOrNull()?.view
            ?: singleViewFallback?.invoke()
            ?: return super.dispatchTouchEvent(ev)
        // Use the pre-transform origin. Core applies the dialog transform in its hit test.
        return press.dispatchPress(
            ev, BakePressSurface.MODAL, dialog.left.toFloat(), (dialog.top - scrollY).toFloat(), resources.displayMetrics.density,
        ) { super.dispatchTouchEvent(ev) }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(
            MeasureSpec.getSize(widthMeasureSpec),
            MeasureSpec.getSize(heightMeasureSpec),
        )
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val w = r - l
        val h = b - t
        backdrop.layout(0, 0, w, h)
        if (hoistedEntries.isNotEmpty()) {
            val density = resources.displayMetrics.density
            for (entry in hoistedEntries) {
                if (entry.isModal) {
                    (entry.view as? BakeView)?.reapplyLastFrame()
                } else {
                    applyOverlayViewportFrame(entry.view, entry.xDp, entry.yDp, entry.wDp, entry.hDp, density)
                }
            }
        } else {
            (singleViewFallback?.invoke() as? BakeView)?.reapplyLastFrame()
        }
    }
}

internal class SheetOverlayState {
    var dialog: Dialog? = null
    var container: FrameLayout? = null
    var hoistedView: View? = null
    var hoistedOrigParent: ViewGroup? = null
    var hoistedOrigIndex: Int = -1
    var hoistedOrigTx: Float = 0f
    var hoistedOrigTy: Float = 0f
    var programmaticDismiss: Boolean = false
}

private fun BakeNativeRootView.collectActiveOverlays(h: Long): List<ResolvedAndroidOverlay> {
    val count = jniOverlayCount(h)
    if (count <= 0) return emptyList()
    val meta = modalState.metaScratch
    val out = ArrayList<ResolvedAndroidOverlay>(count)
    for (i in 0 until count) {
        val view = jniOverlayViewAt(h, i, meta) ?: continue
        out.add(
            ResolvedAndroidOverlay(
                view = view,
                xDp = meta[0],
                yDp = meta[1],
                wDp = meta[2],
                hDp = meta[3],
                isModal = meta[4] != 0f,
                explicitLayer = meta[5] != 0f,
                trapFocus = meta[6] != 0f,
            ),
        )
    }
    return out
}

internal fun BakeNativeRootView.teardownInlineOverlays() {
    restoreHoistedOverlayList(modalState.hoistedInlineOverlays, modalState.inlineContainer)
    val c = modalState.inlineContainer ?: return
    if (c.parent === this) removeView(c)
}

private fun BakeNativeRootView.syncInlineOverlays(entries: List<ResolvedAndroidOverlay>) {
    if (entries.isEmpty()) {
        teardownInlineOverlays()
        return
    }
    val container = modalState.inlineContainer ?: BakeInlineOverlayContainer(
        context = context,
        density = density,
        entriesProvider = { modalState.hoistedInlineOverlays },
    ).also { modalState.inlineContainer = it }
    val allPassThrough = entries.none { it.isModal }
    BakePointerPassThrough.set(container, allPassThrough)
    if (container.parent !== this) {
        (container.parent as? ViewGroup)?.removeView(container)
        addView(container)
    }
    container.bringToFront()
    container.layout(pageScrollView.left, pageScrollView.top, pageScrollView.right, pageScrollView.bottom)
    reconcileAndroidHoisted(entries, container, modalState.hoistedInlineOverlays)
    applyStackedOverlayA11y(entries, modalState.hoistedInlineOverlays)
    for (entry in entries) {
        (entry.view as? BakeModalView)?.lightDismissEnabled = false
        applyOverlayViewportFrame(entry.view, entry.xDp, entry.yDp, entry.wDp, entry.hDp, density)
    }
}

internal fun BakeNativeRootView.syncOverlayAndScrollLock() {
    if (modalState.syncing) return
    modalState.syncing = true
    try {
        val h = nativeHandle
        val locked = fitsContent || (h != 0L && jniRootScrollLocked(h))
        pageScrollView.scrollLocked = locked
        val activeOverlays = if (h != 0L) collectActiveOverlays(h) else emptyList()
        if (activeOverlays.isNotEmpty()) {
            val hasModal = jniHasModal(h)
            val useModalDialog = hasModal && jniTopModalView(h) != null
            val firstModalIdx = activeOverlays.indexOfFirst { it.isModal }.let { if (it < 0) activeOverlays.size else it }
            val inlineEntries = if (useModalDialog) activeOverlays.subList(0, firstModalIdx) else activeOverlays
            val modalEntries = if (useModalDialog) activeOverlays.subList(firstModalIdx, activeOverlays.size) else emptyList()
            val backdropArgb = jniOverlayBackdropArgb(h)

            if (!useModalDialog && (modalState.dialog != null || modalState.hoistedModals.isNotEmpty())) {
                // Restore views leaving the modal dialog to their DOM parents before inlineContainer adopts them.
                dismissModalDialog(clearNativeViewport = true)
            }
            if (useModalDialog) {
                dismissSheetDialog(notifyJs = false)
                removeDecorOuterScrim()
            }
            syncInlineOverlays(inlineEntries)
            if (useModalDialog && modalEntries.isNotEmpty()) {
                presentOrUpdateModalDialog(modalEntries, backdropArgb)
            }
            return
        }
        teardownInlineOverlays()
        if (modalState.dialog != null || modalState.hoistedModals.isNotEmpty()) {
            dismissModalDialog(clearNativeViewport = h != 0L)
        }
        val openSheet = if (h != 0L) jniOpenSheetView(h) else null
        if (openSheet != null) {
            removeDecorOuterScrim()
            presentOrUpdateSheetDialog(openSheet)
            return
        }
        if (sheetState.dialog != null || sheetState.hoistedView != null) {
            dismissSheetDialog(notifyJs = false)
        }
        syncDecorOuterScrim()
    } finally {
        modalState.syncing = false
    }
}

private fun BakeNativeRootView.updateModalViewport(
    wPx: Int,
    hPx: Int,
    insets: WindowInsets?,
    forceSyncCommit: Boolean = false,
) {
    val h = nativeHandle
    if (h == 0L || wPx <= 0 || hPx <= 0) return
    val wDp = wPx.toFloat() / density
    val hDp = hPx.toFloat() / density
    val insPx = when {
        insets != null -> extractSafeAreaInsetsPx(insets)
        else -> hostActivity()?.window?.decorView?.rootWindowInsets?.let(::extractSafeAreaInsetsPx)
            ?: intArrayOf(windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx)
    }
    val topDp = insPx[0].toFloat() / density
    val rightDp = insPx[1].toFloat() / density
    val bottomDp = insPx[2].toFloat() / density
    val leftDp = insPx[3].toFloat() / density
    if (wDp == modalState.lastVpW && hDp == modalState.lastVpH &&
        topDp == modalState.lastInsetTop && rightDp == modalState.lastInsetRight &&
        bottomDp == modalState.lastInsetBottom && leftDp == modalState.lastInsetLeft
    ) {
        return
    }
    modalState.lastVpW = wDp
    modalState.lastVpH = hDp
    modalState.lastInsetTop = topDp
    modalState.lastInsetRight = rightDp
    modalState.lastInsetBottom = bottomDp
    modalState.lastInsetLeft = leftDp
    jniSetModalViewport(h, wDp, hDp, topDp, rightDp, bottomDp, leftDp)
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
}

private fun BakeNativeRootView.restoreHoistedModalViews() {
    if (activePress.owns(BakePressSurface.MODAL)) activePress.clear()
    restoreHoistedOverlayList(modalState.hoistedModals, modalState.container)
}

internal fun BakeNativeRootView.presentOrUpdateModalDialog(topModal: View, backdropArgb: Int) {
    presentOrUpdateModalDialog(
        listOf(
            ResolvedAndroidOverlay(
                view = topModal,
                xDp = 0f,
                yDp = 0f,
                wDp = 0f,
                hDp = 0f,
                isModal = true,
                explicitLayer = false,
                trapFocus = true,
            ),
        ),
        backdropArgb,
    )
}

internal fun BakeNativeRootView.presentOrUpdateModalDialog(entries: List<ResolvedAndroidOverlay>, backdropArgb: Int) {
    for (entry in entries) {
        (entry.view as? BakeModalView)?.lightDismissEnabled = false
    }
    val act = hostActivity()
    if (act == null || act.isFinishing || act.isDestroyed) {
        return
    }
    var dlg = modalState.dialog
    var container = modalState.container
    var backdrop = modalState.backdropView
    if (dlg == null || !dlg.isShowing || container == null || backdrop == null) {
        val newBackdrop = View(act).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        val newContainer = BakeModalDialogContainer(
            context = act,
            backdrop = newBackdrop,
            hoistedEntries = modalState.hoistedModals,
            activePress = activePress,
        ).apply {
            clipChildren = false
            clipToPadding = false
            addView(newBackdrop)
            var lastModalInsets: WindowInsets? = null
            setOnApplyWindowInsetsListener { v, insets ->
                lastModalInsets = insets
                val wPx = if (v.width > 0) v.width else act.window?.decorView?.width ?: this@presentOrUpdateModalDialog.width
                val hPx = if (v.height > 0) v.height else act.window?.decorView?.height ?: this@presentOrUpdateModalDialog.height
                updateModalViewport(wPx, hPx, insets)
                applyImeWindowInsets(insets)
                insets
            }
            if (Build.VERSION.SDK_INT >= 30) {
                setWindowInsetsAnimationCallback(createImeWindowInsetsAnimationCallback())
            }
            addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
                updateModalViewport(v.width, v.height, v.rootWindowInsets ?: lastModalInsets)
            }
        }
        val newDialog = object : BakeInputDialog(act, android.R.style.Theme_Translucent_NoTitleBar, this) {
            @Suppress("DEPRECATION")
            override fun onBackPressed() {
                handleBackPress()
            }

            override fun dispatchKeyEvent(event: KeyEvent): Boolean {
                val handled = super.dispatchKeyEvent(event)
                if (!handled && dismissSoftKeyboardOnEscape(event, window?.decorView)) return true
                return handled
            }
        }.apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            setContentView(newContainer)
            setCancelable(false)
            setCanceledOnTouchOutside(false)
            if (Build.VERSION.SDK_INT >= 33) {
                onBackInvokedDispatcher.registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                ) {
                    handleBackPress()
                }
            } else {
                setOnKeyListener { _, keyCode, event ->
                    if (keyCode == KeyEvent.KEYCODE_BACK) {
                        if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
                            handleBackPress()
                        }
                        true
                    } else {
                        false
                    }
                }
            }
            window?.let { win ->
                win.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
                win.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                win.setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                )
                win.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                win.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
                @Suppress("DEPRECATION")
                if (Build.VERSION.SDK_INT < 35) {
                    win.statusBarColor = Color.TRANSPARENT
                    win.navigationBarColor = Color.TRANSPARENT
                }
                if (Build.VERSION.SDK_INT >= 30) {
                    @Suppress("DEPRECATION")
                    win.setDecorFitsSystemWindows(false)
                } else {
                    @Suppress("DEPRECATION")
                    win.decorView.systemUiVisibility =
                        View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                        View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
                        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                }
                win.attributes = win.attributes.apply {
                    layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= 30) {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    } else {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
                }
            }
        }
        modalState.dialog = newDialog
        modalState.container = newContainer
        modalState.backdropView = newBackdrop
        dlg = newDialog
        container = newContainer
        backdrop = newBackdrop
        val decor = act.window?.decorView
        val seedW = if (decor != null && decor.width > 0) decor.width else width
        val seedH = if (decor != null && decor.height > 0) decor.height else height
        if (seedW > 0 && seedH > 0) {
            updateModalViewport(seedW, seedH, decor?.rootWindowInsets, forceSyncCommit = true)
        }
        newDialog.show()
        newContainer.requestApplyInsets()
    }
    backdrop.setBackgroundColor(backdropArgb)
    reconcileAndroidHoisted(entries, container, modalState.hoistedModals)
    applyStackedOverlayA11y(entries, modalState.hoistedModals)
    for (entry in entries) {
        if (entry.isModal) {
            (entry.view as? BakeView)?.reapplyLastFrame()
        } else {
            applyOverlayViewportFrame(entry.view, entry.xDp, entry.yDp, entry.wDp, entry.hDp, density)
        }
    }
}

internal fun BakeNativeRootView.dismissModalDialog(clearNativeViewport: Boolean) {
    restoreHoistedModalViews()
    val dlg = modalState.dialog
    modalState.dialog = null
    modalState.container = null
    modalState.backdropView = null
    modalState.lastVpW = 0f
    modalState.lastVpH = 0f
    modalState.lastInsetTop = 0f
    modalState.lastInsetRight = 0f
    modalState.lastInsetBottom = 0f
    modalState.lastInsetLeft = 0f
    if (dlg != null) {
        runCatching { if (dlg.isShowing) dlg.dismiss() }
    }
    if (clearNativeViewport) {
        val h = nativeHandle
        if (h != 0L) {
            jniClearModalViewport(h)
        }
    }
    reconcileImeAfterModalDismiss()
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
    // WindowManager moves a floating bottom window above the IME even
    // with ADJUST_NOTHING. Give page-sized sheets a stable layout viewport.
    val fillsPage = height > 0 && sheetView is BakeView && sheetView.frameHeightPx() >= height
    val previous = sheetState.dialog?.window
    if (previous != null && previous.isFloating == fillsPage) dismissSheetDialog(notifyJs = false)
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
            if (Build.VERSION.SDK_INT >= 30) {
                setWindowInsetsAnimationCallback(createImeWindowInsetsAnimationCallback())
            }
            setOnApplyWindowInsetsListener { _, insets ->
                applyImeWindowInsets(insets)
                insets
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

internal fun BakeNativeRootView.dismissSheetDialog(notifyJs: Boolean) {
    val dlg = sheetState.dialog
    if (dlg == null) {
        val v = restoreHoistedSheetView()
        sheetState.container = null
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
        reconcileImeAfterModalDismiss()
        if (notifyJs && v != null) host.dispatchDialogDismissForView(v)
    } finally {
        sheetState.programmaticDismiss = prevFlag
    }
}
