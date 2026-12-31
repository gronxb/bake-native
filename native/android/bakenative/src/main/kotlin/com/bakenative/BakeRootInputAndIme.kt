package com.bakenative

import android.content.Context
import android.os.Build
import android.os.IBinder
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.core.view.OneShotPreDrawListener
import com.bakenative.newer.Insets30

internal class RootImeState(touchSlopPx: Int) {
    var imeAnimTargetOverlapPx: Int = 0
    /** The overlap that the page heard of last, without the pan of the window, and the part of it that the pan had taken. */
    var toldOverlapPx: Int = 0
    var toldPanPx: Int = 0
    /** The last thing the page heard is a keyboard that is open and rests. */
    var toldOpen = false
    val movement = ImeMovement()
    val imeInsetsGate = ImeInsetsGate()
    val keyboardEventDeduplicator = KeyboardEventDeduplicator()
    var tapDownFocusedEdit: EditText? = null
    val tapOutsideTracker = BakeTapOutsideTracker(touchSlopPx)
    val tapHitLoc = IntArray(2)
    val overlapLoc = IntArray(2)
    val below30 = ImeBelow30State()
    var keyboardEventForTest: ((state: String, overlapPx: Int) -> Unit)? = null
}

internal fun BakeNativeRootView.imeOverlay(): ViewGroup? =
    modalState.container?.takeIf { modalState.dialog?.isShowing == true }
        ?: sheetState.container?.takeIf { sheetState.dialog?.isShowing == true }

/**
 * How much of the root, or of the dialog on top of it, a keyboard of [imePx] covers. The pan of the window is not in it: what
 * makes the page shorter must not depend on it, else the page and the pan would push each other. [afterPan] is what is
 * still covered with the pan of now, for what stands on the keyboard and for what the page is told.
 */
internal fun BakeNativeRootView.computeImeOverlapPx(imePx: Int = imeBottomInsetPx, afterPan: Boolean = false): Int {
    val activeModal = imeOverlay()?.takeIf {
        it.height > 0 && it.isAttachedToWindow && (Build.VERSION.SDK_INT >= 30 || !isFloatingSheetOnTop())
    }
    val targetView: View = activeModal ?: this
    if (targetView.height <= 0 || !targetView.isAttachedToWindow) return 0
    val effBottomPx = if (activeModal != null) 0 else effectiveSafeBottomPx()
    val loc = imeState.overlapLoc
    val panPx = if (afterPan) 0 else targetView.windowPanPx(loc)
    targetView.getLocationInWindow(loc)
    return computeImeOverlapWindowPx(
        targetHeightPx = targetView.height,
        effBottomInsetPx = effBottomPx,
        imeBottomInsetPx = imePx,
        rootWindowHeightPx = targetView.rootView?.height ?: 0,
        targetWindowTopPx = loc[1] + panPx,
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
            focus?.let(::clearFocusToPage)
            true
        }
        "isVisible" -> imeBottomInsetPx > 0 || computeImeOverlapPx() > 0
        "getHeight" -> computeKeyboardHeightDpRounded(computeImeOverlapPx(afterPan = true), density)
        else -> null
    }
}

internal const val KEYBOARD_EVENT = "__bakeKeyboard"

/** [overlapPx] and [targetOverlapPx] are without the pan of the window. [panPx] is the part of them that it has taken. */
internal fun BakeNativeRootView.emitKeyboardEvent(
    state: String,
    overlapPx: Int = computeImeOverlapPx(),
    targetOverlapPx: Int = overlapPx,
    progress: Float,
    durationMs: Long = 0L,
    panPx: Int = imePanPx(),
) {
    val takenPx = panPx.coerceIn(0, maxOf(overlapPx, targetOverlapPx, 0))
    imeState.keyboardEventForTest?.invoke(state, maxOf(0, overlapPx - takenPx))
    imeState.toldOverlapPx = overlapPx
    imeState.toldPanPx = takenPx
    imeState.toldOpen = state == "didShow"
    if (nativeHandle == 0L) return
    if (host.batchRegistry.applying) {
        host.batchRegistry.afterBatch { emitKeyboardEvent(state, overlapPx, targetOverlapPx, progress, durationMs, panPx) }
        return
    }
    val phase = when (state) {
        "didShow" -> 1
        "willShow" -> 2
        "willHide" -> 3
        "move" -> 4
        else -> 0
    }
    val visible = overlapPx > 0 || imeBottomInsetPx > 0 || (phase == 2 && targetOverlapPx > 0)
    val observed = withDeferredListSync {
        nativeKeyboardFrame(
            nativeHandle, (overlapPx / density).toDouble(), (targetOverlapPx / density).toDouble(), (takenPx / density).toDouble(),
            if (ignoresSafeArea) (windowSafeBottomPx / density).toDouble() else 0.0,
            progress.toDouble(), durationMs.toDouble(), phase, visible,
        )
    }
    if (observed) sendHostEventValue(KEYBOARD_EVENT, null)
}

/** The open keyboard rests, and only the pan has changed. Returns whether the page wants to hear of it. */
internal fun BakeNativeRootView.tellPan(panPx: Int): Boolean {
    val overlapPx = imeState.toldOverlapPx
    imeState.toldPanPx = panPx
    imeState.keyboardEventForTest?.invoke("pan", maxOf(0, overlapPx - panPx))
    if (nativeHandle == 0L) return false
    val overlap = (overlapPx / density).toDouble()
    val inset = if (ignoresSafeArea) (windowSafeBottomPx / density).toDouble() else 0.0
    return withDeferredListSync {
        nativeKeyboardFrame(nativeHandle, overlap, overlap, (panPx / density).toDouble(), inset, 1.0, 0.0, 1, true)
    }
}

private fun windowImeState(insets: WindowInsets?): Pair<Int, Boolean> {
    if (Build.VERSION.SDK_INT < 30 || insets == null) return 0 to false
    return Insets30.imeBottom(insets) to Insets30.imeVisible(insets)
}

internal fun BakeNativeRootView.reconcileImeAfterModalDismiss() {
    if (Build.VERSION.SDK_INT < 30) {
        // A page that is hidden or goes away asks nothing. One that comes back reads it again.
        devState.imeWatcher?.takeIf { it.isWatching }?.let { watcher ->
            reportImeBelow30(laidOut = null)
            watcher.refresh()
        }
        if (isAttachedToWindow) requestApplyInsets()
        return
    }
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

    if (!isSoftKeyboardVisibleForBack(
            sdkInt = Build.VERSION.SDK_INT,
            imeBottomInsetPx = if (Build.VERSION.SDK_INT >= 30) imeBottomInsetPx else readImeBelow30(),
            imeAnimating = imeState.imeInsetsGate.isAnimating,
            hasLiveWindowInsets = hasLiveWindowInsets,
            rootWindowImeInsetPx = rootImePx,
            rootWindowImeVisible = rootImeVisible,
            modalWindowImeInsetPx = modalImePx,
            modalWindowImeVisible = modalImeVisible,
            sheetWindowImeInsetPx = sheetImePx,
            sheetWindowImeVisible = sheetImeVisible,
        )
    ) {
        if (hasLiveWindowInsets) forgetClosedKeyboard()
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
        Insets30.hideIme(controllerView)
        return true
    }

    // Neither InputMethodManager nor live WindowInsets confirmed an open IME: clear any stale
    // cached inset so Back falls through cleanly to CloseWatcher / overlays without deadlocking.
    forgetClosedKeyboard()
    return false
}

/**
 * Back found no keyboard, but this root still counts one. The page may know it too, and the insets to come change nothing.
 * Below API 30 the number stays: Back reads the window itself, and the layout that closes the keyboard tells the page.
 */
private fun BakeNativeRootView.forgetClosedKeyboard() {
    val previousPx = imeBottomInsetPx
    if (Build.VERSION.SDK_INT < 30 || previousPx <= 0) return
    imeBottomInsetPx = 0
    // An animation that still runs tells its own end.
    if (imeState.imeInsetsGate.isAnimating) return
    if (imeState.imeInsetsGate.end(currentPx = 0)) tellImeAtRest(previousPx)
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
            (focusRoot?.rootWindowInsets?.let { Insets30.imeBottom(it) } ?: 0) > 0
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
    container: ViewGroup, ev: MotionEvent, surface: BakePressSurface, originX: Float, originY: Float, density: Float,
    dispatch: () -> Boolean,
): Boolean {
    var activated = false
    if (ev.actionMasked != MotionEvent.ACTION_DOWN && !owns(surface)) {
        val handled = dispatch()
        stream?.after(container, ev, handled)
        return handled
    }
    stream?.before(container, ev)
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
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) tellDown()
    stream?.after(container, ev, handled || activated)
    // Android delivers no terminal event if neither the target nor CSS took this down.
    if (ev.actionMasked == MotionEvent.ACTION_DOWN && !handled && !activated && owns(surface)) clear()
    return handled || activated
}

internal fun BakeNativeRootView.dispatchTouchEventImpl(
    ev: MotionEvent,
    callSuper: (MotionEvent) -> Boolean,
): Boolean = dispatchEditingTouch(this, ev) {
    activePress.dispatchPress(this, ev, BakePressSurface.PAGE, pageScrollView.x, pageScrollView.y, density) {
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
            !host.stoppedScroll(ev) &&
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
internal fun View.windowImeBottomPx(): Int =
    if (Build.VERSION.SDK_INT >= 30) rootWindowInsets?.let { Insets30.imeBottom(it) } ?: 0 else 0

internal fun BakeNativeRootView.applyImeWindowInsets(insets: WindowInsets, rootImePx: Int = 0) {
    if (Build.VERSION.SDK_INT < 30) return
    val prevIme = imeBottomInsetPx
    imeBottomInsetPx = maxOf(Insets30.imeBottom(insets), rootImePx)
    val nextIme = imeBottomInsetPx
    if (!imeState.imeInsetsGate.reportsChange(prevIme, nextIme)) return
    // A non-animated IME resize (e.g. numeric to text) delivers insets before
    // adjustResize shrinks the form. Measure only the overlap left after layout.
    OneShotPreDrawListener.add(imeOverlay() ?: this) {
        if (imeBottomInsetPx != nextIme || !imeState.imeInsetsGate.reportsChange(prevIme, nextIme)) return@add
        imeState.imeInsetsGate.end(currentPx = nextIme)
        tellImeAtRest(prevIme)
    }
}

/** Says once that the keyboard rests at [BakeNativeRootView.imeBottomInsetPx]. Before, it was [previousPx] high. */
internal fun BakeNativeRootView.tellImeAtRest(previousPx: Int) {
    val overlap = computeImeOverlapPx()
    val motion = imeState.movement.motion
    if (motion != null && (motion.isRunning || motion.isUnsettled)) {
        imeState.movement.overlapPx = overlap
        motion.settle(overlap, imeBottomInsetPx > 0, maxOf(previousPx, imeBottomInsetPx))
        return
    }
    val open = overlap > 0 || imeBottomInsetPx > 0
    emitKeyboardEvent(
        state = if (open) "didShow" else "didHide",
        overlapPx = overlap,
        targetOverlapPx = overlap,
        progress = if (open) 1f else 0f,
    )
}
