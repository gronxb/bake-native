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
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.core.view.OneShotPreDrawListener

internal class RootImeState(touchSlopPx: Int) {
    var visualPanStartPx: Float? = null
    var visualPanning: Boolean = false
    var keyboardAvoidanceMode: String = "auto"
    var imeAnimTargetOverlapPx: Int = 0
    val imeInsetsGate = ImeInsetsGate()
    val keyboardEventDeduplicator = KeyboardEventDeduplicator()
    var tapDownFocusedEdit: EditText? = null
    val tapOutsideTracker = BakeTapOutsideTracker(touchSlopPx)
    val tapHitLoc = IntArray(2)
    var tapDownOverPopover: Boolean = false
}

private fun BakeNativeRootView.imeOverlay(): ViewGroup? =
    modalState.container?.takeIf { modalState.dialog?.isShowing == true }
        ?: sheetState.container?.takeIf {
            sheetState.dialog?.run { isShowing && window?.isFloating == false } == true
        }

internal fun BakeNativeRootView.computeImeOverlapPx(overrideImePx: Int? = null): Int {
    val activeModal = imeOverlay()?.takeIf { it.height > 0 && it.isAttachedToWindow }
    val targetView: View = activeModal ?: this
    if (targetView.height <= 0 || !targetView.isAttachedToWindow) return 0
    val effBottomPx = if (activeModal != null) 0 else effectiveSafeInsetsPx()[2]
    val loc = IntArray(2)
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
    val frame = Rect()
    targetView.getWindowVisibleDisplayFrame(frame)
    return computeImeOverlapDisplayFramePx(
        targetHeightPx = targetView.height,
        effBottomInsetPx = effBottomPx,
        visibleFrameHeightPx = frame.height(),
        visibleFrameBottomPx = frame.bottom,
        targetWindowTopPx = loc[1],
    )
}

internal fun BakeNativeRootView.handleKeyboardModuleCallTyped(method: String, args: List<Any?>): Any? {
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
        "isVisible" -> imeBottomInsetPx > 0 || computeImeOverlapPx() > 0
        "getHeight" -> computeKeyboardHeightDpRounded(computeImeOverlapPx(), density)
        "setAvoidanceMode" -> {
            imeState.keyboardAvoidanceMode = normalizeKeyboardAvoidanceMode(args.firstOrNull())
            updateImeKeyboardAvoidance()
            true
        }
        else -> null
    }
}

internal fun BakeNativeRootView.emitKeyboardEvent(
    state: String,
    overlapPx: Int = computeImeOverlapPx(),
    targetOverlapPx: Int = overlapPx,
    progress: Float,
    durationMs: Long = 0L,
) {
    if (nativeHandle == 0L) return
    if (host.batchRegistry.applying) {
        host.batchRegistry.afterBatch { emitKeyboardEvent(state, overlapPx, targetOverlapPx, progress, durationMs) }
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
            nativeHandle, (overlapPx / density).toDouble(), (targetOverlapPx / density).toDouble(),
            if (ignoresSafeArea) (windowSafeBottomPx / density).toDouble() else 0.0,
            progress.toDouble(), durationMs.toDouble(), phase, visible,
        )
    }
    if (observed) sendHostEventValue("__bakeKeyboard", null)
}

internal fun BakeNativeRootView.updateImeKeyboardAvoidanceImpl(
    explicitOverlapPx: Int? = null,
    explicitFocused: View? = null,
) {
    val modal = imeOverlay()
    if (modal != null) {
        val field = modal.findFocus() as? EditText
        val overlap = explicitOverlapPx ?: computeImeOverlapPx()
        if (field == null || overlap == 0 || imeState.keyboardAvoidanceMode == "manual") {
            imePanByUser = false
            modal.scrollTo(0, 0)
            return
        }
        if (imePanByUser) {
            modal.scrollTo(0, modal.scrollY.coerceIn(0, overlap))
            return
        }
        val bottom = run {
            val bounds = Rect()
            field.getDrawingRect(bounds)
            modal.offsetDescendantRectToMyCoords(field, bounds)
            bounds.bottom.toFloat()
        }
        val (_, pan) = computeImeKeyboardAvoidance(
            modal.height, 0, overlap, bottom, 0, 12f * density,
        )
        modal.scrollTo(0, (-pan).toInt())
        return
    }
    if (fitsContent) return
    if (imeState.keyboardAvoidanceMode == "manual") {
        imePanByUser = false
        if (imePanOffsetPx != 0f) {
            imePanOffsetPx = 0f
            pageScrollView.translationY = 0f
        }
        return
    }
    val overlapPx = explicitOverlapPx ?: computeImeOverlapPx()
    val focused = explicitFocused ?: findFocus()
    if (overlapPx <= 0 || height <= 0 || focused !is EditText) {
        imePanByUser = false
        if (imePanOffsetPx != 0f) {
            imePanOffsetPx = 0f
            pageScrollView.translationY = 0f
        }
        return
    }
    if (imePanByUser) {
        setImePan(dragVisualPan(imePanOffsetPx, 0f, overlapPx))
        return
    }
    val effBottomPx = effectiveSafeInsetsPx()[2]
    val rootLoc = IntArray(2)
    val focusLoc = IntArray(2)
    getLocationInWindow(rootLoc)
    focused.getLocationInWindow(focusLoc)
    val focusedBottomUntranslated = (focusLoc[1] - rootLoc[1] + focused.height).toFloat() - imePanOffsetPx
    val contentH = pageScrollView.getChildAt(0)?.height ?: 0
    val availScroll = if (!pageScrollView.scrollLocked) {
        (contentH - pageScrollView.height - pageScrollView.scrollY).coerceAtLeast(0)
    } else {
        0
    }
    val (scrollBy, panPx) = computeImeKeyboardAvoidance(
        rootHeightPx = height,
        effBottomInsetPx = effBottomPx,
        imeOverlapPx = overlapPx,
        focusedBottomUntranslatedPx = focusedBottomUntranslated,
        availScrollPx = availScroll,
        marginPx = 12f * density,
    )
    if (scrollBy > 0) {
        pageScrollView.scrollBy(0, scrollBy)
    }
    if (panPx != imePanOffsetPx) {
        imePanOffsetPx = panPx
        pageScrollView.translationY = panPx
    }
}

internal fun BakeNativeRootView.setImePan(panPx: Float) {
    if (panPx == imePanOffsetPx) return
    imePanOffsetPx = panPx
    pageScrollView.translationY = panPx
}

private fun windowImeState(insets: WindowInsets?): Pair<Int, Boolean> {
    if (Build.VERSION.SDK_INT < 30 || insets == null) return 0 to false
    val bottomPx = insets.getInsets(WindowInsets.Type.ime()).bottom
    val visible = insets.isVisible(WindowInsets.Type.ime())
    return bottomPx to visible
}

internal fun BakeNativeRootView.reconcileImeAfterModalDismiss() {
    imePanByUser = false
    val prevIme = imeBottomInsetPx
    val nextIme = windowImeBottomPx()
    imeBottomInsetPx = nextIme
    imeState.imeInsetsGate.end(currentPx = nextIme)
    if (prevIme > 0 && nextIme == 0) {
        val overlap = computeImeOverlapPx()
        imeState.imeAnimTargetOverlapPx = overlap
        updateImeKeyboardAvoidance(overlap)
        emitKeyboardEvent(
            state = "didHide",
            overlapPx = overlap,
            targetOverlapPx = overlap,
            progress = 0f,
            durationMs = 0L,
        )
        emitVisualViewportIfChanged()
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
    if (flags != 0) {
        onAfterNativeMutation()
        return true
    }
    if (!jniTopOverlayIsModal(h)) {
        val topView = jniTopOverlayView(h)
        if (jniDismissTopOverlay(h)) {
            if (topView != null) {
                host.dispatchDismissForView(topView)
            }
            if (viewportWDp > 0f && viewportHDp > 0f) {
                jniCommit(h, viewportWDp, viewportHDp, density)
            }
            onAfterNativeMutation()
            return true
        }
    }
    onAfterNativeMutation()
    return false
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

/**
 * A vertical drag pans the visual viewport while the keyboard covers a locked page and nothing
 * under the finger scrolls that way (`dragVisualPan`). Returns whether it took the event: the
 * children had a cancel when it began.
 */
internal fun BakeNativeRootView.panVisualViewport(
    ev: MotionEvent,
    surface: ViewGroup,
    callSuper: (MotionEvent) -> Boolean,
): Boolean {
    when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
            imeState.visualPanning = false
            imeState.visualPanStartPx = null
            if (surface.findFocus() is EditText && (surface !== this || pageScrollView.scrollLocked) &&
                computeImeOverlapPx() > 0
            ) {
                visualPanDrag.down(ev.rawX, ev.rawY)
                imeState.visualPanStartPx = if (surface === this) imePanOffsetPx else -surface.scrollY.toFloat()
            }
            return false
        }
        MotionEvent.ACTION_MOVE -> {
            val start = imeState.visualPanStartPx ?: return false
            val dy = ev.rawY - visualPanDrag.downY
            val covered = computeImeOverlapPx()
            if (!imeState.visualPanning) {
                if (!visualPanDrag.isVertical(ev.rawX, ev.rawY) || !visualPanHasRoom(start, dy, covered)) return false
                // A drag up moves the content down: a scroller under the finger that can goes first.
                if (scrollsUnder(surface, ev.x, ev.y, if (dy < 0) 1 else -1)) {
                    imeState.visualPanStartPx = null
                    return false
                }
                imeState.visualPanning = true
                imePanByUser = true
                val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
                callSuper(cancel)
                cancel.recycle()
            }
            val pan = dragVisualPan(start, dy, covered)
            if (surface === this) setImePan(pan) else surface.scrollTo(0, (-pan).toInt())
            emitVisualViewportIfChanged()
            return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
            imeState.visualPanStartPx = null
            if (!imeState.visualPanning) return false
            imeState.visualPanning = false
            imeState.tapDownFocusedEdit = null
            imeState.tapOutsideTracker.onCancel()
            return true
        }
    }
    return imeState.visualPanning
}

/** Whether a view under `(x, y)` (in `group`'s coordinates) other than the locked page can
 *  scroll in `direction`. */
private fun BakeNativeRootView.scrollsUnder(group: ViewGroup, x: Float, y: Float, direction: Int): Boolean {
    val local = FloatArray(2)
    return firstChildInReversePaintOrder(group) { c ->
        if (c.visibility != View.VISIBLE) return@firstChildInReversePaintOrder false
        if (!transformPointToChildLocal(group, c, x, y, local)) return@firstChildInReversePaintOrder false
        val childIsBake = c is BakeView
        val childClips = !childIsBake || c.clipsHitTesting()
        val inChild = BakeHitTestLogic.isPointInBox(local[0], local[1], c.width, c.height)
        if (!BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = inChild,
                childIsBakeContainer = childIsBake,
                childClipsHitTest = childClips,
                childPassesPointerThrough = BakePointerPassThrough.isPassThrough(c),
            )
        ) {
            return@firstChildInReversePaintOrder false
        }
        if (inChild && c !== pageScrollView && !BakePointerPassThrough.isPassThrough(c) && c.canScrollVertically(direction)) {
            return@firstChildInReversePaintOrder true
        }
        c is ViewGroup && scrollsUnder(c, local[0], local[1], direction)
    }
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
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> clear()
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
): Boolean {
    if (panVisualViewport(ev, this, callSuper)) {
        if (activePress.owns(BakePressSurface.PAGE)) activePress.clear()
        return true
    }
    when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
            imeState.tapDownFocusedEdit = rootView?.findFocus() as? EditText
            imeState.tapDownOverPopover = lightDismiss.down()
            imeState.tapOutsideTracker.onDown(ev.rawX, ev.rawY)
        }
        MotionEvent.ACTION_MOVE -> imeState.tapOutsideTracker.onMove(ev.rawX, ev.rawY)
        MotionEvent.ACTION_CANCEL -> {
            imeState.tapDownFocusedEdit = null
            imeState.tapOutsideTracker.onCancel()
        }
    }
    val handled = activePress.dispatchPress(ev, BakePressSurface.PAGE, pageScrollView.x, pageScrollView.y, density) {
        val childHandled = callSuper(ev)
        // A press no element sent reaches the page's pointerdown listeners after the elements.
        host.routePagePointerDown(ev)
        val down = ev.actionMasked == MotionEvent.ACTION_DOWN
        childHandled || keepsUnclaimedPress(
            down, childHandled, down && imeState.tapDownFocusedEdit != null, down && imeState.tapDownOverPopover,
        )
    }
    if (ev.actionMasked == MotionEvent.ACTION_UP) {
        val prevFocused = imeState.tapDownFocusedEdit
        val wasTap = imeState.tapOutsideTracker.consumeWasTap()
        imeState.tapDownFocusedEdit = null
        if (wasTap) lightDismiss.tap(ev.x, ev.y, pageScrollView.x, pageScrollView.y, density)
        // A press whose pointerdown default the page prevented keeps the focus where it is.
        if (wasTap && prevFocused != null && rootView?.findFocus() === prevFocused &&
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
                post {
                    if (rootView?.findFocus() === prevFocused) dismissKeyboardForUserInteraction(this)
                }
            }
        }
    }
    return handled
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
    if (!imeState.imeInsetsGate.reportsChange(prevIme, nextIme)) return
    // A non-animated IME resize (e.g. numeric to text) delivers insets before
    // adjustResize shrinks the form. Measure only the overlap left after layout.
    OneShotPreDrawListener.add(this) {
        if (imeBottomInsetPx != nextIme || !imeState.imeInsetsGate.reportsChange(prevIme, nextIme)) return@add
        imeState.imeInsetsGate.end(currentPx = nextIme)
        val overlap = computeImeOverlapPx()
        updateImeKeyboardAvoidance(overlap)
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
            updateImeKeyboardAvoidance()
            val frac = computeImeAnimationProgress(imeAnim.interpolatedFraction, showing)
            emitKeyboardEvent(
                state = "move",
                overlapPx = overlap,
                targetOverlapPx = imeState.imeAnimTargetOverlapPx,
                progress = frac,
                durationMs = imeAnim.durationMillis,
            )
            emitVisualViewportIfChanged()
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
                updateImeKeyboardAvoidance()
                emitKeyboardEvent(
                    state = if (overlap > 0 || imeBottomInsetPx > 0) "didShow" else "didHide",
                    overlapPx = overlap,
                    targetOverlapPx = overlap,
                    progress = if (overlap > 0 || imeBottomInsetPx > 0) 1f else 0f,
                    durationMs = 0L,
                )
                emitVisualViewportIfChanged()
            }
            surface.invalidate()
        }
    }
}
