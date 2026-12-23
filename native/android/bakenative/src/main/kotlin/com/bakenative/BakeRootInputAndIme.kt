package com.bakenative

import android.annotation.TargetApi
import android.content.Context
import android.graphics.Rect
import android.os.Build
import android.os.IBinder
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.core.view.OneShotPreDrawListener

internal class RootImeState(touchSlopPx: Int) {
    var imeAnimTargetOverlapPx: Int = 0
    val imeInsetsGate = ImeInsetsGate()
    val keyboardEventDeduplicator = KeyboardEventDeduplicator()
    var tapDownFocusedEdit: EditText? = null
    val tapOutsideTracker = BakeTapOutsideTracker(touchSlopPx)
    val tapHitLoc = IntArray(2)
    val imeLocScratch = IntArray(2)
    val imeScreenLocScratch = IntArray(2)
    val imeVisibleFrameScratch = Rect()
    val imeFrameDpScratch = DoubleArray(4)
    var lastEmittedOverlapPx: Int = -1
    var lastEmittedVisible: Boolean = false
    var lastEmittedScreenX: Double = Double.NaN
    var lastEmittedScreenY: Double = Double.NaN
    var lastEmittedFrameW: Double = Double.NaN
    var lastEmittedFrameH: Double = Double.NaN
    var scrollObserver: ViewTreeObserver.OnScrollChangedListener? = null
    var scrollObserverTree: ViewTreeObserver? = null
    var keyboardEmitterForTest: ((String, Int, Int, Boolean, Double, Double, Double, Double) -> Unit)? = null
}

private fun BakeNativeRootView.imeOverlay(): ViewGroup? =
    modalState.container?.takeIf { modalState.dialog?.isShowing == true }
        ?: sheetState.container?.takeIf { sheetState.dialog?.isShowing == true }

internal fun BakeNativeRootView.activeImeSurface(): View {
    val modal = modalState.container?.takeIf { modalState.dialog?.isShowing == true && it.height > 0 && it.isAttachedToWindow }
    val sheet = sheetState.container?.takeIf { sheetState.dialog?.isShowing == true && it.height > 0 && it.isAttachedToWindow }
    if (sheet != null && sheet.findFocus() != null) return sheet
    if (modal != null && modal.findFocus() != null) return modal
    if (findFocus() != null) return this
    return modal ?: sheet ?: this
}

internal fun BakeNativeRootView.computeImeOverlapPx(overrideImePx: Int? = null): Int {
    val targetView = activeImeSurface()
    if (targetView.height <= 0 || !targetView.isAttachedToWindow) return 0
    val effBottomPx = if (targetView !== this) 0 else effectiveSafeInsetsPx()[2]
    val loc = imeState.imeLocScratch
    targetView.getLocationInWindow(loc)
    if (Build.VERSION.SDK_INT >= 30) {
        val imePx = overrideImePx ?: imeBottomInsetPx
        val rootH = targetView.rootView?.height ?: 0
        return computeImeOverlapWindowPx(
            targetHeightPx = targetView.height,
            effBottomInsetPx = effBottomPx,
            imeBottomInsetPx = imePx,
            rootWindowHeightPx = rootH,
            targetWindowTopPx = loc[1],
        )
    }
    val screenLoc = imeState.imeScreenLocScratch
    targetView.getLocationOnScreen(screenLoc)
    val frame = imeState.imeVisibleFrameScratch
    targetView.getWindowVisibleDisplayFrame(frame)
    return computeImeOverlapDisplayFramePx(
        targetHeightPx = targetView.height,
        effBottomInsetPx = effBottomPx,
        visibleFrameHeightPx = frame.height(),
        visibleFrameBottomPx = frame.bottom,
        targetWindowTopPx = loc[1],
        targetScreenTopPx = screenLoc[1],
    )
}

internal fun BakeNativeRootView.fillImeWindowFrameDp(
    overrideImePx: Int? = null,
    out: DoubleArray = imeState.imeFrameDpScratch,
) {
    val targetView = activeImeSurface()
    val decor = targetView.rootView
    val winW = if (decor != null && decor.width > 0) decor.width else width
    val winH = if (decor != null && decor.height > 0) decor.height else height
    if (Build.VERSION.SDK_INT >= 30) {
        val imePx = overrideImePx ?: imeBottomInsetPx
        val insets = (targetView.rootWindowInsets ?: rootWindowInsets)?.getInsets(WindowInsets.Type.ime())
        val leftPx = if (imePx > 0) (insets?.left ?: 0) else 0
        val rightPx = if (imePx > 0) (insets?.right ?: 0) else 0
        computeImeWindowFrameDp(winW, winH, leftPx, rightPx, imePx, density, out)
        return
    }
    val loc = imeState.imeLocScratch
    val screenLoc = imeState.imeScreenLocScratch
    val frame = imeState.imeVisibleFrameScratch
    targetView.getLocationInWindow(loc)
    targetView.getLocationOnScreen(screenLoc)
    targetView.getWindowVisibleDisplayFrame(frame)
    val imePx = overrideImePx ?: computeDisplayFrameImeHeightPx(
        rootWindowHeightPx = winH,
        visibleFrameHeightPx = frame.height(),
        visibleFrameBottomPx = frame.bottom,
        targetWindowTopPx = loc[1],
        targetScreenTopPx = screenLoc[1],
    )
    computeImeWindowFrameDp(winW, winH, 0, 0, imePx, density, out)
}

internal fun BakeNativeRootView.syncImeScrollObserver(active: Boolean) {
    if (!active) {
        val listener = imeState.scrollObserver ?: return
        val tree = imeState.scrollObserverTree
        if (tree != null && tree.isAlive) {
            tree.removeOnScrollChangedListener(listener)
        } else if (viewTreeObserver.isAlive) {
            viewTreeObserver.removeOnScrollChangedListener(listener)
        }
        imeState.scrollObserverTree = null
        return
    }
    if (imeState.scrollObserverTree != null && imeState.scrollObserverTree?.isAlive == true) return
    if (!viewTreeObserver.isAlive) return
    val listener = imeState.scrollObserver ?: ViewTreeObserver.OnScrollChangedListener {
        reconcileImeOverlapIfMoved()
    }.also { imeState.scrollObserver = it }
    viewTreeObserver.addOnScrollChangedListener(listener)
    imeState.scrollObserverTree = viewTreeObserver
}

internal fun BakeNativeRootView.reconcileImeOverlapIfMoved() {
    if (imeState.imeInsetsGate.isAnimating || !isAttachedToWindow) return
    val imeOpen = if (Build.VERSION.SDK_INT >= 30) {
        imeBottomInsetPx > 0 || imeState.lastEmittedVisible
    } else {
        imeState.lastEmittedVisible
    }
    if (!imeOpen) return
    val overlap = computeImeOverlapPx()
    val frame = imeState.imeFrameDpScratch
    fillImeWindowFrameDp(overrideImePx = null, out = frame)
    if (overlap == imeState.lastEmittedOverlapPx &&
        frame[0] == imeState.lastEmittedScreenX &&
        frame[1] == imeState.lastEmittedScreenY &&
        frame[2] == imeState.lastEmittedFrameW &&
        frame[3] == imeState.lastEmittedFrameH
    ) {
        return
    }
    imeState.imeAnimTargetOverlapPx = overlap
    emitKeyboardEvent(
        state = "didShow",
        overlapPx = overlap,
        targetOverlapPx = overlap,
        progress = 1f,
        durationMs = 0L,
    )
}

internal fun BakeNativeRootView.handleKeyboardModuleCallTyped(method: String): Any? {
    return when (method) {
        "dismiss" -> {
            val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            val focus = findFocus() ?: modalState.dialog?.currentFocus ?: sheetState.dialog?.currentFocus
            val token = focus?.windowToken ?: windowToken
            if (token != null) {
                imm?.hideSoftInputFromWindow(token, 0)
            }
            focus?.clearFocus()
            true
        }
        "isVisible" -> imeBottomInsetPx > 0 || imeState.lastEmittedVisible || computeImeOverlapPx() > 0
        "getHeight" -> computeKeyboardHeightDpRounded(computeImeOverlapPx(), density)
        else -> null
    }
}

internal fun BakeNativeRootView.emitKeyboardEvent(
    state: String,
    overlapPx: Int = computeImeOverlapPx(),
    targetOverlapPx: Int = overlapPx,
    progress: Float,
    durationMs: Long = 0L,
    frameImePx: Int? = null,
    explicitVisible: Boolean? = null,
) {
    val phase = when (state) {
        "didShow" -> 1
        "willShow" -> 2
        "willHide" -> 3
        "move" -> 4
        else -> 0
    }
    val visible = explicitVisible ?: (overlapPx > 0 || imeBottomInsetPx > 0 || (phase == 2 && targetOverlapPx > 0))
    val frame = imeState.imeFrameDpScratch
    fillImeWindowFrameDp(overrideImePx = frameImePx, out = frame)
    imeState.lastEmittedOverlapPx = overlapPx
    imeState.lastEmittedVisible = visible
    imeState.lastEmittedScreenX = frame[0]
    imeState.lastEmittedScreenY = frame[1]
    imeState.lastEmittedFrameW = frame[2]
    imeState.lastEmittedFrameH = frame[3]
    syncImeScrollObserver(visible)
    imeState.keyboardEmitterForTest?.invoke(
        state, overlapPx, targetOverlapPx, visible, frame[0], frame[1], frame[2], frame[3],
    )
    if (nativeHandle == 0L) return
    if (host.batchRegistry.applying) {
        host.batchRegistry.afterBatch {
            emitKeyboardEvent(state, overlapPx, targetOverlapPx, progress, durationMs, frameImePx, explicitVisible)
        }
        return
    }
    val observed = withDeferredListSync {
        nativeKeyboardFrame(
            nativeHandle, (overlapPx / density).toDouble(), (targetOverlapPx / density).toDouble(),
            if (ignoresSafeArea) (windowSafeBottomPx / density).toDouble() else 0.0,
            progress.toDouble(), durationMs.toDouble(), phase, visible,
            frame[0], frame[1], frame[2], frame[3],
        )
    }
    if (observed) sendHostEventValue("__bakeKeyboard", null)
}

private fun windowImeState(insets: WindowInsets?): Pair<Int, Boolean> {
    if (Build.VERSION.SDK_INT < 30 || insets == null) return 0 to false
    val bottomPx = insets.getInsets(WindowInsets.Type.ime()).bottom
    val visible = insets.isVisible(WindowInsets.Type.ime())
    return bottomPx to visible
}

internal fun BakeNativeRootView.reconcileImeAfterModalDismiss() {
    val prevIme = imeBottomInsetPx
    val nextIme = windowImeBottomPx()
    imeBottomInsetPx = nextIme
    imeState.imeInsetsGate.end(currentPx = nextIme)
    if (prevIme > 0 && nextIme == 0) {
        val overlap = computeImeOverlapPx()
        imeState.imeAnimTargetOverlapPx = overlap
        emitKeyboardEvent(
            state = "didHide",
            overlapPx = overlap,
            targetOverlapPx = overlap,
            progress = 0f,
            durationMs = 0L,
        )
    }
    if (isAttachedToWindow) {
        requestApplyInsets()
    }
}

internal fun BakeNativeRootView.dismissVisibleImeOnBack(
    hideSoftInput: ((IBinder) -> Boolean)? = null,
): Boolean {
    val activeModalDialog = modalState.dialog?.takeIf { it.isShowing }
    val activeSheetDialog = sheetState.dialog?.takeIf { it.isShowing }
    val rootInsets = if (Build.VERSION.SDK_INT >= 30) rootView?.rootWindowInsets ?: rootWindowInsets else null
    val modalInsets = if (Build.VERSION.SDK_INT >= 30 && activeModalDialog != null) {
        activeModalDialog.window?.decorView?.rootWindowInsets ?: modalState.container?.rootWindowInsets
    } else {
        null
    }
    val sheetInsets = if (Build.VERSION.SDK_INT >= 30 && activeSheetDialog != null) {
        activeSheetDialog.window?.decorView?.rootWindowInsets ?: sheetState.container?.rootWindowInsets
    } else {
        null
    }
    val (rootImePx, rootImeVisible) = windowImeState(rootInsets)
    val (modalImePx, modalImeVisible) = windowImeState(modalInsets)
    val (sheetImePx, sheetImeVisible) = windowImeState(sheetInsets)

    val liveImeConfirmed =
        rootImePx > 0 ||
            rootImeVisible ||
            modalImePx > 0 ||
            modalImeVisible ||
            sheetImePx > 0 ||
            sheetImeVisible
    val hasLiveWindowInsets = Build.VERSION.SDK_INT >= 30 &&
        (activeModalDialog == null || modalInsets != null) &&
        (activeSheetDialog == null || sheetInsets != null) &&
        (activeModalDialog != null || activeSheetDialog != null || rootInsets != null)

    val preApi30OverlapPx = if (Build.VERSION.SDK_INT < 30) {
        val rawOverlapPx = computeImeOverlapPx()
        if (activeModalDialog != null || ignoresSafeArea || effectiveSafeInsetsPx()[2] == 0) {
            (rawOverlapPx - windowSafeBottomPx).coerceAtLeast(0)
        } else {
            rawOverlapPx
        }
    } else {
        0
    }
    val preApi30MinImeHeightPx = if (Build.VERSION.SDK_INT < 30) (100f * density).toInt() else 0

    if (!isSoftKeyboardVisibleForBack(
            sdkInt = Build.VERSION.SDK_INT,
            imeBottomInsetPx = imeBottomInsetPx,
            imeAnimating = imeState.imeInsetsGate.isAnimating,
            hasLiveWindowInsets = hasLiveWindowInsets,
            rootWindowImeInsetPx = rootImePx,
            rootWindowImeVisible = rootImeVisible,
            modalWindowImeInsetPx = modalImePx,
            modalWindowImeVisible = modalImeVisible,
            sheetWindowImeInsetPx = sheetImePx,
            sheetWindowImeVisible = sheetImeVisible,
            preApi30OverlapPx = preApi30OverlapPx,
            preApi30MinImeHeightPx = preApi30MinImeHeightPx,
        )
    ) {
        if (Build.VERSION.SDK_INT >= 30 && hasLiveWindowInsets && !imeState.imeInsetsGate.isAnimating && imeBottomInsetPx > 0) {
            imeBottomInsetPx = 0
        }
        return false
    }

    val hideWithToken: (IBinder) -> Boolean = hideSoftInput ?: run {
        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        { token -> imm?.hideSoftInputFromWindow(token, 0) == true }
    }
    val targetWindow = selectBackImeTargetWindow(
        hasActiveModal = activeModalDialog != null,
        hasActiveSheet = activeSheetDialog != null,
        rootWindowImeInsetPx = rootImePx,
        rootWindowImeVisible = rootImeVisible,
        modalWindowImeInsetPx = modalImePx,
        modalWindowImeVisible = modalImeVisible,
        sheetWindowImeInsetPx = sheetImePx,
        sheetWindowImeVisible = sheetImeVisible,
    )

    val modalToken = activeModalDialog?.currentFocus?.windowToken
        ?: activeModalDialog?.window?.decorView?.windowToken
        ?: modalState.container?.takeIf { activeModalDialog != null }?.windowToken
    val sheetToken = activeSheetDialog?.currentFocus?.windowToken
        ?: activeSheetDialog?.window?.decorView?.windowToken
        ?: sheetState.container?.takeIf { activeSheetDialog != null }?.windowToken
    val rootToken = findFocus()?.windowToken
        ?: rootView?.findFocus()?.windowToken
        ?: windowToken
        ?: rootView?.windowToken

    val orderedTokens = when (targetWindow) {
        BackImeTargetWindow.MODAL -> listOfNotNull(modalToken, rootToken, sheetToken)
        BackImeTargetWindow.SHEET -> listOfNotNull(sheetToken, rootToken, modalToken)
        BackImeTargetWindow.ROOT -> listOfNotNull(rootToken, modalToken, sheetToken)
    }.distinct()

    for (token in orderedTokens) {
        if (hideWithToken(token)) {
            return true
        }
    }

    if (Build.VERSION.SDK_INT >= 30 && liveImeConfirmed) {
        val controllerView = when (targetWindow) {
            BackImeTargetWindow.MODAL -> activeModalDialog?.currentFocus
                ?: activeModalDialog?.window?.decorView
                ?: modalState.container
            BackImeTargetWindow.SHEET -> activeSheetDialog?.currentFocus
                ?: activeSheetDialog?.window?.decorView
                ?: sheetState.container
            BackImeTargetWindow.ROOT -> findFocus() ?: rootView ?: this
        } ?: this
        controllerView.windowInsetsController?.hide(WindowInsets.Type.ime())
        return true
    }

    // Neither InputMethodManager nor live WindowInsets confirmed an open IME: clear any stale
    // cached inset so Back falls through cleanly to CloseWatcher / overlays without deadlocking.
    if (imeBottomInsetPx > 0) {
        imeBottomInsetPx = 0
    }
    return false
}

internal fun BakeNativeRootView.handleBackPressImpl(): Boolean {
    if (dismissVisibleImeOnBack()) return true
    val testCloseRequest = closeRequestDispatcherForTest
    if (testCloseRequest != null) {
        return testCloseRequest() != 0
    }
    val h = nativeHandle
    if (h == 0L) return false
    val flags = jniDispatchEventFlags(h, 0L, "closerequest", 0.0, null)
    onAfterNativeMutation()
    return flags != 0
}

internal fun BakeNativeRootView.dismissSoftKeyboardOnEscape(event: KeyEvent, focusRoot: View?): Boolean {
    val focused = focusRoot?.findFocus() as? EditText
    val imeVisible = if (Build.VERSION.SDK_INT >= 30) {
        imeBottomInsetPx > 0 ||
            (focusRoot?.rootWindowInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: 0) > 0
    } else {
        true
    }
    if (!shouldDismissSoftKeyboardOnEscape(
            event.keyCode,
            event.action,
            event.isCanceled,
            focused != null,
            imeVisible,
        )
    ) {
        return false
    }
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    val token = focused?.windowToken ?: focusRoot?.windowToken ?: windowToken
    if (token != null) {
        imm?.hideSoftInputFromWindow(token, 0)
        return true
    }
    return false
}

/** Android dispatch chooses the native recipient before the CSS commit can move it. */
internal inline fun BakeActivePress.dispatchPress(
    ev: MotionEvent, surface: BakePressSurface, originX: Float, originY: Float, density: Float,
    dispatch: () -> Boolean,
): Boolean {
    var activated = false
    if (ev.actionMasked != MotionEvent.ACTION_DOWN && !owns(surface)) return dispatch()
    when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
            if (density > 0f && (ev.buttonState == 0 || ev.isButtonPressed(MotionEvent.BUTTON_PRIMARY))) {
                activated = down(
                    ev.getPointerId(0), ev.rawX, ev.rawY,
                    (ev.x - originX) / density, (ev.y - originY) / density, surface,
                )
            }
        }
        MotionEvent.ACTION_MOVE -> move(ev.rawX, ev.rawY)
        MotionEvent.ACTION_POINTER_UP -> up(ev.getPointerId(ev.actionIndex))
        MotionEvent.ACTION_UP -> release(
            ev.getPointerId(0), ev.rawX, ev.rawY, (ev.x - originX) / density, (ev.y - originY) / density,
        )
        MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> clear()
    }
    val handled = dispatch()
    if (activated) flushDown()
    // Android delivers no terminal event if neither the target nor CSS took this down.
    if (ev.actionMasked == MotionEvent.ACTION_DOWN && !handled && !activated && owns(surface)) clear()
    return handled || activated
}

internal fun BakeNativeRootView.dispatchTouchEventImpl(
    ev: MotionEvent,
    callSuper: (MotionEvent) -> Boolean,
): Boolean = dispatchEditingTouch(this, ev) {
    activePress.dispatchPress(ev, BakePressSurface.PAGE, pageScrollView.x, pageScrollView.y, density) {
        callSuper(ev)
    }
}

/** Dialog windows dispatch independently of the page. Track focus and dismiss in the receiving window. */
internal inline fun BakeNativeRootView.dispatchEditingTouch(
    source: View,
    ev: MotionEvent,
    dispatch: () -> Boolean,
): Boolean {
    val windowRoot = source.rootView
    when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
            imeState.tapDownFocusedEdit = windowRoot.findFocus() as? EditText
            imeState.tapOutsideTracker.onDown(ev.rawX, ev.rawY)
        }
        MotionEvent.ACTION_MOVE -> imeState.tapOutsideTracker.onMove(ev.rawX, ev.rawY)
        MotionEvent.ACTION_CANCEL -> {
            imeState.tapDownFocusedEdit = null
            imeState.tapOutsideTracker.onCancel()
        }
    }
    val handled = dispatch()
    if (ev.actionMasked == MotionEvent.ACTION_UP) {
        val prevFocused = imeState.tapDownFocusedEdit
        val wasTap = imeState.tapOutsideTracker.consumeWasTap()
        imeState.tapDownFocusedEdit = null
        // A press whose pointerdown default the page prevented keeps the focus where it is.
        if (wasTap && prevFocused != null && windowRoot.findFocus() === prevFocused &&
            !host.pointerDownPrevented(ev.downTime)
        ) {
            prevFocused.getLocationOnScreen(imeState.tapHitLoc)
            val inside = BakeTapOutsideTracker.isPointInsideRect(
                x = ev.rawX,
                y = ev.rawY,
                left = imeState.tapHitLoc[0],
                top = imeState.tapHitLoc[1],
                width = prevFocused.width,
                height = prevFocused.height,
            )
            if (!inside) {
                // View posts performClick on ACTION_UP. Let a toolbar click transfer
                // focus before deciding whether this tap should dismiss the IME.
                source.post {
                    if (source.isAttachedToWindow && windowRoot.findFocus() === prevFocused) {
                        dismissKeyboardForUserInteraction(source)
                    }
                }
            }
        }
    }
    return handled || (ev.actionMasked == MotionEvent.ACTION_DOWN && imeState.tapDownFocusedEdit != null)
}

/**
 * The keyboard's height in this view's window. A host whose window fits the system windows
 * (decorFitsSystemWindows, the default before Android 15's edge-to-edge) consumes the ime
 * insets in its decor, so they reach this view as 0 and no insets animation runs; the
 * window's own insets still say how tall the keyboard is.
 */
internal fun BakeNativeRootView.windowImeBottomPx(): Int =
    if (Build.VERSION.SDK_INT >= 30) rootWindowInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: 0 else 0

internal fun BakeNativeRootView.applyImeWindowInsets(insets: WindowInsets, rootImePx: Int = 0) {
    if (Build.VERSION.SDK_INT < 30) return
    val prevIme = imeBottomInsetPx
    imeBottomInsetPx = maxOf(insets.getInsets(WindowInsets.Type.ime()).bottom, rootImePx)
    val nextIme = imeBottomInsetPx
    if (!imeState.imeInsetsGate.reportsChange(prevIme, nextIme)) {
        if (nextIme > 0 && !imeState.imeInsetsGate.isAnimating) {
            reconcileImeOverlapIfMoved()
        }
        return
    }
    // A non-animated IME resize (e.g. numeric to text) delivers insets before
    // adjustResize shrinks the form. Measure only the overlap left after layout.
    OneShotPreDrawListener.add(imeOverlay() ?: this) {
        if (imeBottomInsetPx != nextIme || !imeState.imeInsetsGate.reportsChange(prevIme, nextIme)) return@add
        imeState.imeInsetsGate.end(currentPx = nextIme)
        val overlap = computeImeOverlapPx()
        emitKeyboardEvent(
            state = if (overlap > 0 || imeBottomInsetPx > 0) "didShow" else "didHide",
            overlapPx = overlap,
            targetOverlapPx = overlap,
            progress = if (overlap > 0 || imeBottomInsetPx > 0) 1f else 0f,
        )
    }
}

@TargetApi(30)
internal fun BakeNativeRootView.createImeWindowInsetsAnimationCallback(): WindowInsetsAnimation.Callback {
    return object : WindowInsetsAnimation.Callback(
        WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE,
    ) {
        private var showing = false

        override fun onPrepare(animation: WindowInsetsAnimation) {
            if ((animation.typeMask and WindowInsets.Type.ime()) != 0) imeState.imeInsetsGate.prepare(animation)
        }

        override fun onStart(
            animation: WindowInsetsAnimation,
            bounds: WindowInsetsAnimation.Bounds,
        ): WindowInsetsAnimation.Bounds {
            if ((animation.typeMask and WindowInsets.Type.ime()) != 0) {
                val activeInsets = imeOverlay()?.rootWindowInsets ?: rootWindowInsets
                val endIme = activeInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: bounds.upperBound.bottom
                // Insets already describe the end frame. A shorter keyboard is still visible,
                // even when adjustResize leaves no overlap with this view.
                showing = endIme > 0
                val targetOverlap = computeImeOverlapPx(overrideImePx = endIme)
                imeState.imeAnimTargetOverlapPx = targetOverlap
                if (!imeState.imeInsetsGate.start(animation, endIme)) return bounds
                emitKeyboardEvent(
                    state = if (showing) "willShow" else "willHide",
                    overlapPx = computeImeOverlapPx(),
                    targetOverlapPx = targetOverlap,
                    progress = if (showing) 0f else 1f,
                    durationMs = animation.durationMillis,
                    frameImePx = endIme,
                    explicitVisible = showing || imeBottomInsetPx > 0,
                )
            }
            return bounds
        }

        override fun onProgress(
            insets: WindowInsets,
            runningAnimations: MutableList<WindowInsetsAnimation>,
        ): WindowInsets {
            val imeAnim = runningAnimations.firstOrNull { imeState.imeInsetsGate.acceptsProgress(it) } ?: return insets
            imeBottomInsetPx = insets.getInsets(WindowInsets.Type.ime()).bottom
            val overlap = computeImeOverlapPx()
            val frac = computeImeAnimationProgress(imeAnim.interpolatedFraction, showing)
            emitKeyboardEvent(
                state = "move",
                overlapPx = overlap,
                targetOverlapPx = imeState.imeAnimTargetOverlapPx,
                progress = frac,
                durationMs = imeAnim.durationMillis,
            )
            return insets
        }

        override fun onEnd(animation: WindowInsetsAnimation) {
            val gate = imeState.imeInsetsGate
            if (!gate.awaitFinalLayout(animation)) return
            val surface = imeOverlay() ?: this@createImeWindowInsetsAnimationCallback
            OneShotPreDrawListener.add(surface) {
                val endIme = surface.rootWindowInsets?.getInsets(WindowInsets.Type.ime())?.bottom ?: imeBottomInsetPx
                if (!gate.end(animation, endIme)) return@add
                imeBottomInsetPx = endIme
                val overlap = computeImeOverlapPx()
                imeState.imeAnimTargetOverlapPx = overlap
                emitKeyboardEvent(
                    state = if (overlap > 0 || imeBottomInsetPx > 0) "didShow" else "didHide",
                    overlapPx = overlap,
                    targetOverlapPx = overlap,
                    progress = if (overlap > 0 || imeBottomInsetPx > 0) 1f else 0f,
                    durationMs = 0L,
                )
            }
            surface.invalidate()
        }
    }
}
