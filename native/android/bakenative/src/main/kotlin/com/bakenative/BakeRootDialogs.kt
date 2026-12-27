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
import androidx.lifecycle.findViewTreeLifecycleOwner
import androidx.lifecycle.findViewTreeViewModelStoreOwner
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.findViewTreeSavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import com.bakenative.newer.Back33
import com.bakenative.newer.ImeAnimation30

private open class BakeInputDialog(
    activity: android.app.Activity,
    theme: Int,
    private val root: BakeNativeRootView,
) : Dialog(activity, theme) {
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        root.noteKeyDown(event)
        return super.dispatchKeyEvent(event)
    }

    override fun onStart() {
        super.onStart()
        // A window of its own would take the direction of the device.
        window?.decorView?.layoutDirection = root.layoutDirection
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        val decor = window?.decorView ?: return super.dispatchTouchEvent(ev)
        return root.dispatchEditingTouch(decor, ev) { super.dispatchTouchEvent(ev) }
    }

    /** A plain Dialog has none of the owners that Compose looks for. It gets those of the page's window. */
    override fun show() {
        window?.decorView?.let { top ->
            top.setViewTreeLifecycleOwner(root.findViewTreeLifecycleOwner())
            top.setViewTreeViewModelStoreOwner(root.findViewTreeViewModelStoreOwner())
            top.setViewTreeSavedStateRegistryOwner(root.findViewTreeSavedStateRegistryOwner())
        }
        super.show()
    }
}

internal class ModalOverlayState {
    var dialog: Dialog? = null
    var stripWatch: ModalStripWatch? = null
    var container: ViewGroup? = null
    var backdropView: View? = null
    val hoistedModals = ArrayList<HoistedOverlayRecord>(4)
    val hoistedView: View? get() = if (hoistedModals.isEmpty()) null else hoistedModals[hoistedModals.size - 1].androidView
    var inlineContainer: BakeInlineOverlayContainer? = null
    val hoistedInlineOverlays = ArrayList<HoistedOverlayRecord>(4)
    val activeScratch = ArrayList<ResolvedOverlaySlot>(4)
    val retainedScratch = ArrayList<HoistedOverlayRecord>(4)
    val singleModalScratch = ArrayList<ResolvedOverlaySlot>(1)
    val metaScratch = FloatArray(8)
    var lastBackdropArgb: Int = 0
    var hasBackdropArgb: Boolean = false
    var lastInlinePassThrough: Boolean = false
    var hasInlinePassThrough: Boolean = false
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
    private val hoistedEntries: ArrayList<HoistedOverlayRecord>,
    private val activePress: BakeActivePress? = null,
    private val singleViewFallback: (() -> View?)? = null,
    private val onHoverEvent: ((ViewGroup, MotionEvent) -> Unit)? = null,
) : BakeView(context) {
    constructor(
        context: android.content.Context,
        backdrop: View,
        hoistedViewProvider: () -> View?,
        activePress: BakeActivePress? = null,
    ) : this(
        context = context,
        backdrop = backdrop,
        hoistedEntries = ArrayList(0),
        activePress = activePress,
        singleViewFallback = hoistedViewProvider,
    )

    override fun dispatchHoverEvent(ev: MotionEvent): Boolean {
        val handled = super.dispatchHoverEvent(ev)
        onHoverEvent?.invoke(this, ev)
        return handled
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        val press = activePress ?: return super.dispatchTouchEvent(ev)
        var dialog: View? = null
        for (i in hoistedEntries.size - 1 downTo 0) {
            if (hoistedEntries[i].isModal) {
                dialog = hoistedEntries[i].androidView
                break
            }
        }
        if (dialog == null && hoistedEntries.isNotEmpty()) {
            dialog = hoistedEntries[hoistedEntries.size - 1].androidView
        }
        if (dialog == null) dialog = singleViewFallback?.invoke()
        if (dialog == null) return super.dispatchTouchEvent(ev)
        // Use the pre-transform origin. Core applies the dialog transform in its hit test.
        return press.dispatchPress(
            this, ev, BakePressSurface.MODAL, dialog.left.toFloat(), (dialog.top - scrollY).toFloat(), resources.displayMetrics.density,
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
            for (i in 0 until hoistedEntries.size) {
                val entry = hoistedEntries[i]
                if (entry.isModal) {
                    (entry.androidView as? BakeView)?.reapplyLastFrame()
                } else {
                    applyOverlayViewportFrame(entry.androidView, entry.xDp, entry.yDp, entry.wDp, entry.hDp, density)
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

private fun BakeNativeRootView.collectActiveOverlaysIntoScratch(h: Long): Int {
    val count = jniOverlayCount(h)
    val scratch = modalState.activeScratch
    if (count <= 0) {
        clearTrailingOverlaySlots(scratch, 0)
        return 0
    }
    val meta = modalState.metaScratch
    var writeIdx = 0
    for (i in 0 until count) {
        val view = jniOverlayViewAt(h, i, meta) ?: continue
        val slot = if (writeIdx < scratch.size) {
            scratch[writeIdx]
        } else {
            ResolvedOverlaySlot().also { scratch.add(it) }
        }
        slot.set(
            view = view,
            xDp = meta[0],
            yDp = meta[1],
            wDp = meta[2],
            hDp = meta[3],
            isModal = meta[4] != 0f,
            explicitLayer = meta[5] != 0f,
            trapFocus = meta[6] != 0f,
            inWindow = meta[7] != 0f,
        )
        writeIdx++
    }
    clearTrailingOverlaySlots(scratch, writeIdx)
    return writeIdx
}

internal fun BakeNativeRootView.teardownInlineOverlays() {
    modalState.hasInlinePassThrough = false
    restoreHoistedOverlayList(modalState.hoistedInlineOverlays, modalState.inlineContainer)
    // A running sync still reads its list of layers, and clears it at the end.
    if (modalState.hoistedModals.isEmpty() && !modalState.syncing) {
        clearTrailingOverlaySlots(modalState.activeScratch, 0)
        clearTrailingOverlaySlots(modalState.singleModalScratch, 0)
        modalState.retainedScratch.clear()
    }
    val c = modalState.inlineContainer ?: return
    if (c.parent === this) removeView(c)
}

internal fun BakeNativeRootView.syncInlineOverlays(
    entries: ArrayList<ResolvedOverlaySlot>,
    start: Int,
    end: Int,
) {
    if (start >= end) {
        if (modalState.hoistedInlineOverlays.isNotEmpty() || modalState.inlineContainer?.parent === this) {
            teardownInlineOverlays()
        }
        return
    }
    var allPassThrough = true
    for (i in start until end) {
        if (entries[i].isModal) {
            allPassThrough = false
            break
        }
    }
    val targetL = pageScrollView.left
    val targetT = pageScrollView.top
    val targetR = pageScrollView.right
    val targetB = pageScrollView.bottom
    val existingContainer = modalState.inlineContainer
    if (existingContainer != null &&
        existingContainer.parent === this &&
        childCount > 0 &&
        getChildAt(childCount - 1) === existingContainer &&
        existingContainer.left == targetL &&
        existingContainer.top == targetT &&
        existingContainer.right == targetR &&
        existingContainer.bottom == targetB &&
        modalState.hasInlinePassThrough &&
        modalState.lastInlinePassThrough == allPassThrough &&
        isOverlaySliceUnchanged(
            entries,
            start,
            end,
            existingContainer,
            0,
            modalState.hoistedInlineOverlays,
            density,
            AndroidOverlayHostOps,
        )
    ) {
        return
    }
    val container = existingContainer ?: BakeInlineOverlayContainer(
        context = context,
        density = density,
        entries = modalState.hoistedInlineOverlays,
    ).also { modalState.inlineContainer = it }
    if (!modalState.hasInlinePassThrough || modalState.lastInlinePassThrough != allPassThrough) {
        BakePointerPassThrough.set(container, allPassThrough)
        modalState.lastInlinePassThrough = allPassThrough
        modalState.hasInlinePassThrough = true
    }
    if (container.parent !== this) {
        (container.parent as? ViewGroup)?.removeView(container)
        addView(container)
    }
    if (childCount == 0 || getChildAt(childCount - 1) !== container) {
        container.bringToFront()
    }
    if (container.left != targetL || container.top != targetT || container.right != targetR || container.bottom != targetB) {
        container.layout(targetL, targetT, targetR, targetB)
    }
    reconcileOverlaySlice(
        entries = entries,
        start = start,
        end = end,
        container = container,
        baseChildIndex = 0,
        records = modalState.hoistedInlineOverlays,
        retainedScratch = modalState.retainedScratch,
        density = density,
        ops = AndroidOverlayHostOps,
    )
}

internal fun BakeNativeRootView.syncOverlayAndScrollLock() {
    if (modalState.syncing) return
    modalState.syncing = true
    try {
        val h = nativeHandle
        val locked = fitsContent || (h != 0L && jniRootScrollLocked(h))
        pageScrollView.scrollLocked = locked
        val activeCount = if (h != 0L) collectActiveOverlaysIntoScratch(h) else 0
        if (activeCount > 0) {
            applyActiveOverlayStack(
                entries = modalState.activeScratch,
                activeCount = activeCount,
                useModalDialog = modalState.activeScratch[activeCount - 1].inWindow,
                backdropArgb = jniOverlayBackdropArgb(h),
                openSheetView = jniOpenSheetView(h),
            )
            return
        }
        if (modalState.hoistedInlineOverlays.isNotEmpty() || modalState.inlineContainer?.parent === this) {
            teardownInlineOverlays()
        }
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
        clearTrailingOverlaySlots(modalState.activeScratch, 0)
        clearTrailingOverlaySlots(modalState.singleModalScratch, 0)
        modalState.retainedScratch.clear()
        modalState.syncing = false
    }
}

private fun BakeNativeRootView.updateModalViewport(
    wPx: Int,
    hPx: Int,
    insets: WindowInsets?,
    window: WindowInsets?,
    forceSyncCommit: Boolean = false,
) {
    val h = nativeHandle
    if (h == 0L || wPx <= 0 || hPx <= 0) return
    val wDp = wPx.toFloat() / density
    val hDp = hPx.toFloat() / density
    val insPx = when {
        insets != null -> extractSafeAreaInsetsPx(insets, window)
        else -> hostActivity()?.window?.decorView?.rootWindowInsets?.let { extractSafeAreaInsetsPx(it, it) }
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
    val scratch = modalState.singleModalScratch
    val slot = if (scratch.isEmpty()) ResolvedOverlaySlot().also { scratch.add(it) } else scratch[0]
    slot.set(
        view = topModal,
        xDp = 0f,
        yDp = 0f,
        wDp = 0f,
        hDp = 0f,
        isModal = true,
        explicitLayer = false,
        trapFocus = true,
    )
    try {
        presentOrUpdateModalDialog(scratch, 0, 1, backdropArgb)
    } finally {
        slot.clearView()
    }
}

internal fun BakeNativeRootView.presentOrUpdateModalDialog(
    entries: ArrayList<ResolvedOverlaySlot>,
    start: Int,
    end: Int,
    backdropArgb: Int,
) {
    var dlg = modalState.dialog
    var container = modalState.container
    var backdrop = modalState.backdropView
    syncModalBarIcons()
    if (dlg != null &&
        dlg.isShowing &&
        container != null &&
        backdrop != null &&
        modalState.hasBackdropArgb &&
        modalState.lastBackdropArgb == backdropArgb &&
        isOverlaySliceUnchanged(
            entries,
            start,
            end,
            container,
            1,
            modalState.hoistedModals,
            density,
            AndroidOverlayHostOps,
        )
    ) {
        return
    }
    val act = hostActivity()
    if (act == null || act.isFinishing || act.isDestroyed) {
        return
    }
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
            onHoverEvent = { modalView, ev -> host.routeHover(ev, modalView.width, modalView.height, modalView) },
        ).apply {
            clipChildren = false
            clipToPadding = false
            addView(newBackdrop)
            var lastModalInsets: WindowInsets? = null
            setOnApplyWindowInsetsListener { v, insets ->
                lastModalInsets = insets
                val wPx = if (v.width > 0) v.width else act.window?.decorView?.width ?: this@presentOrUpdateModalDialog.width
                val hPx = if (v.height > 0) v.height else act.window?.decorView?.height ?: this@presentOrUpdateModalDialog.height
                updateModalViewport(wPx, hPx, insets, v.rootWindowInsets)
                applyImeWindowInsets(insets)
                insets
            }
            if (Build.VERSION.SDK_INT >= 30) {
                ImeAnimation30.observe(this, this@presentOrUpdateModalDialog)
                addOnAttachStateChangeListener(BakeImeInsetWatcher(this@presentOrUpdateModalDialog, this))
            } else {
                addOnAttachStateChangeListener(BakeImeWatcher(this@presentOrUpdateModalDialog, this))
            }
            addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
                val window = v.rootWindowInsets
                updateModalViewport(v.width, v.height, window ?: lastModalInsets, window)
            }
        }
        val newDialog = object : BakeInputDialog(act, android.R.style.Theme_Translucent_NoTitleBar, this) {
            override fun onStop() {
                if (modalState.dialog === this) modalState.stopStripWatch()
                super.onStop()
            }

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
                Back33.registerDefault(Back33.dispatcherOf(this)) { handleBackPress() }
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
        if (Build.VERSION.SDK_INT < 35) {
            newDialog.window?.let { window ->
                modalState.stripWatch = ModalStripWatch(modalState, density) { BakeBarIcons.set(window, it) }
            }
        }
        syncModalBarIcons()
        val decor = act.window?.decorView
        val seedW = if (decor != null && decor.width > 0) decor.width else width
        val seedH = if (decor != null && decor.height > 0) decor.height else height
        if (seedW > 0 && seedH > 0) {
            val window = decor?.rootWindowInsets
            val h = nativeHandle
            updateModalViewport(seedW, seedH, window, window, forceSyncCommit = true)
            // That commit can close the root, which took this dialog out of the state. Shown now, it would lock the app.
            if (h != nativeHandle) return
            // That commit gave the layers of this window their new boxes.
            if (entries === modalState.activeScratch) collectActiveOverlaysIntoScratch(h)
        }
        newDialog.show()
        modalState.stripWatch?.observe(newContainer)
        newContainer.requestApplyInsets()
    }
    if (!modalState.hasBackdropArgb || modalState.lastBackdropArgb != backdropArgb) {
        backdrop.setBackgroundColor(backdropArgb)
        modalState.lastBackdropArgb = backdropArgb
        modalState.hasBackdropArgb = true
    }
    reconcileOverlaySlice(
        entries = entries,
        start = start,
        end = end,
        container = container,
        baseChildIndex = 1,
        records = modalState.hoistedModals,
        retainedScratch = modalState.retainedScratch,
        density = density,
        ops = AndroidOverlayHostOps,
    )
}

internal fun BakeNativeRootView.dismissModalDialog(clearNativeViewport: Boolean) {
    restoreHoistedModalViews()
    clearTrailingOverlaySlots(modalState.singleModalScratch, 0)
    if (modalState.hoistedInlineOverlays.isEmpty() && !modalState.syncing) {
        clearTrailingOverlaySlots(modalState.activeScratch, 0)
        modalState.retainedScratch.clear()
    }
    val dlg = modalState.dialog
    modalState.stopStripWatch()
    modalState.dialog = null
    modalState.container = null
    modalState.backdropView = null
    modalState.hasBackdropArgb = false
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
    // WindowManager moves a floating bottom window above the IME even
    // with ADJUST_NOTHING. Give page-sized sheets a stable layout viewport.
    val fillsPage = height > 0 && sheetView is BakeView && sheetView.frameHeightPx() >= height
    val previous = sheetState.dialog?.window
    val needsOtherWindow = previous != null && previous.isFloating == fillsPage
    val focused = if (needsOtherWindow || sheetState.hoistedView !== sheetView) sheetView.findFocus() else null
    if (focused == null) {
        placeSheet(sheetView, fillsPage, needsOtherWindow)
    } else {
        keepFocus(focused) { placeSheet(sheetView, fillsPage, needsOtherWindow) }
    }
}

private fun BakeNativeRootView.placeSheet(sheetView: View, fillsPage: Boolean, needsOtherWindow: Boolean) {
    val act = hostActivity()
    if (act == null || act.isFinishing || act.isDestroyed) {
        return
    }
    if (needsOtherWindow) dismissSheetDialog(notifyJs = false)
    var dlg = sheetState.dialog
    var container = sheetState.container
    if (dlg == null || !dlg.isShowing || container == null) {
        val newContainer = object : FrameLayout(act) {
            override fun dispatchTouchEvent(ev: MotionEvent): Boolean =
                activePress.dispatchPress(this, ev, BakePressSurface.SHEET, 0f, 0f, resources.displayMetrics.density) {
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
                ImeAnimation30.observe(this, this@placeSheet)
                // The system moves a floating sheet above the keyboard, so its window's inset goes back to 0 while the
                // keyboard is open. The insets that such a sheet is given say it once.
                if (fillsPage) addOnAttachStateChangeListener(BakeImeInsetWatcher(this@placeSheet, this))
            } else {
                addOnAttachStateChangeListener(BakeImeWatcher(this@placeSheet, this))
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
    if (!dlg.isShowing) {
        imeState.below30.pageKeepsKeyboard = imeBottomInsetPx > 0
        dlg.show()
    }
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
