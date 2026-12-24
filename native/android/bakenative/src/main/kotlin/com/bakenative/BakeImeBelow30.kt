package com.bakenative

import android.animation.ValueAnimator
import android.graphics.Rect
import android.util.Log
import android.view.View
import android.view.ViewTreeObserver

/**
 * How far the keyboard reaches into a window below API 30, in px from the window's bottom edge, or 0. The same
 * order as WindowInsetsCompat: a window with adjustResize has the keyboard in its system inset, one with
 * adjustPan only in the visible frame. The navigation bar is in both, so what the stable inset covers is not
 * the keyboard. All positions are on the screen, because a window need not start at its top.
 */
internal fun imeBottomBelow30(
    systemBottomPx: Int,
    stableBottomPx: Int,
    windowBottomOnScreenPx: Int,
    visibleBottomOnScreenPx: Int,
): Int {
    if (systemBottomPx > stableBottomPx) return systemBottomPx
    if (visibleBottomOnScreenPx <= 0) return 0
    val coveredPx = windowBottomOnScreenPx - visibleBottomOnScreenPx
    return if (coveredPx > stableBottomPx) coveredPx else 0
}

/**
 * The same for a window with adjustNothing, which is told nothing. The extra window of [BakeImeWindow] on it is: only a
 * keyboard covers a part of that one, because it ends above the bar, or at the end of the screen when there is no bar. All
 * positions are on the screen. The window with the page can end above the extra one.
 */
internal fun imeBottomFromExtraWindow(
    windowBottomPx: Int,
    systemBottomPx: Int,
    stableBottomPx: Int,
    extraBottomPx: Int,
    extraVisibleBottomPx: Int,
): Int {
    val coveredPx = minOf(extraBottomPx, windowBottomPx) - extraVisibleBottomPx
    if (coveredPx <= 0) return 0
    val fromBottomPx = coveredPx + systemBottomPx
    return if (fromBottomPx > stableBottomPx) fromBottomPx else 0
}

/**
 * The system has another frame for the page than the page was told, so its two ends differ. In a window that Android has
 * switched to adjustPan by itself an open keyboard is in the visible end too, and then the extra window has the same one:
 * read, not measured. Only for a window that fills its frame, and no other has an extra window.
 */
internal fun isPageBehind(windowBottomPx: Int, systemBottomPx: Int, visibleBottomPx: Int, extraVisibleBottomPx: Int): Boolean =
    visibleBottomPx != windowBottomPx - systemBottomPx && visibleBottomPx != extraVisibleBottomPx

/** The bottom of the part of a window that the user can see, on the screen, or 0 when it is not known. */
internal fun interface VisibleBottom {
    fun of(window: View): Int
}

/**
 * Asks the system process, so it is not for every layout. The answer is the window's display frame as the system has it
 * now, less the insets that the window was told last. While the screen turns or is split the frame is already the new
 * one, and the window still has its old size: the difference between the two looks like a keyboard.
 */
private class SystemVisibleBottom : VisibleBottom {
    private val frame = Rect()

    override fun of(window: View): Int {
        frame.setEmpty()
        window.getWindowVisibleDisplayFrame(frame)
        return frame.bottom
    }
}

internal class ImeBelow30State {
    var visibleBottom: VisibleBottom = SystemVisibleBottom()
    var animationsAreOn: () -> Boolean = ValueAnimator::areAnimatorsEnabled
    val location = IntArray(2)

    /** What the page was told last, or is on its way to. */
    var overlapPx = 0
    var motion: BakeImeMotion? = null

    /** The keyboard was open for the page when the floating sheet came, so the page is told until the sheet has gone. */
    var pageKeepsKeyboard = false

    /** The last reading is the system inset, which comes in one message with the size. */
    var isInset = false

    /** The page was told that one. When the keyboard leaves the inset it has gone, and nothing has to be asked again. */
    var wasInset = false

    /** A reading that does not count yet. See [SystemVisibleBottom]. */
    val question = ImeQuestion()

    var hostLayout: BakeImeHostLayout? = null

    /** To the end of the main thread's queue, in place of the same one that is still there. */
    var post: (View, Runnable) -> Unit = { view, action ->
        view.removeCallbacks(action)
        view.post(action)
    }

    /**
     * Lays the window out once more with the frame and the insets that the system has by then. Only new attributes make
     * the view root ask for them, so it gets its own again. A plain requestLayout() would keep the old ones. False when no layout comes.
     */
    var layOutAgain: (View) -> Boolean = { window ->
        try {
            BakeImeWindow.windowManagerOf(window).updateViewLayout(window, window.layoutParams)
            true
        } catch (e: IllegalArgumentException) {
            // The window has just gone, and the keyboard over it with it.
            Log.i("BakeIme", "No other layout for the keyboard: $e")
            false
        }
    }
}

/**
 * Follows the keyboard over the window of [view] below API 30, which has no insets for the keyboard and no
 * animation of them: [BakeImeMotion] makes the movement. Whatever tells a window about the keyboard there also lays it out. The root has one
 * while it is visible, and each of its dialogs has one, because a dialog is a window of its own.
 */
internal class BakeImeWatcher(val root: BakeNativeRootView, private val view: View) :
    ViewTreeObserver.OnGlobalLayoutListener, View.OnAttachStateChangeListener {
    private var observed: ViewTreeObserver? = null
    private var imeWindow: BakeImeWindow? = null

    val isWatching: Boolean get() = observed != null

    /** The dialog on top has the keyboard, else the root. */
    val isOnTop: Boolean get() = view === root.imeOwnerBelow30()

    fun contains(other: View): Boolean {
        var at: Any? = other
        while (at is View && at !== view) at = at.parent
        return at === view
    }

    /** Another window has come to the top, or has left it. */
    fun refresh() {
        imeWindow?.refresh()
    }

    fun start() {
        if (observed != null) return
        observed = view.viewTreeObserver.also { it.addOnGlobalLayoutListener(this) }
        imeWindow = BakeImeWindow.join(view.rootView, this)
        if (view !== root) root.devState.imeWatcher?.refresh()
        // The keyboard may have come or gone while nobody watched, and nothing has to lay out again.
        if (view.isLaidOut && isOnTop) root.reportImeBelow30(laidOut = null)
    }

    fun stop() {
        observed?.let { if (it.isAlive) it.removeOnGlobalLayoutListener(this) }
        observed = null
        root.imeState.below30.run {
            motion?.stop()
            question.forget()
        }
        // Closing it must not come back here.
        val left = imeWindow ?: return
        imeWindow = null
        left.remove(this)
    }

    override fun onViewAttachedToWindow(v: View) = start()

    override fun onViewDetachedFromWindow(v: View) = stop()

    override fun onGlobalLayout() {
        // The host can change the mode at any time, and the page's own window can hear of that first.
        imeWindow?.followMode()
        onLayoutOf(view.rootView)
    }

    /** Not at once: the extra window closes from inside its own layout, or while the focus moves. */
    fun readLater() = root.imeState.below30.post(view, reading)

    private val reading = Runnable { if (isWatching && isOnTop) root.reportImeBelow30(laidOut = null) }

    /** [window] is the one with the page or dialog, or the extra one on top of it. */
    fun onLayoutOf(window: View) {
        if (isOnTop) root.reportImeBelow30(window)
    }
}

/** The system moves a floating sheet above the keyboard and tells its window nothing. */
internal fun BakeNativeRootView.isFloatingSheetOnTop(): Boolean =
    sheetState.dialog?.window?.isFloating == true && imeOverlay() === sheetState.container

/**
 * The view whose window says how far the keyboard reaches, or null when none can: a field in a floating sheet reports
 * nothing. But the page heard of a keyboard that was open before the sheet came, and hears of it until it closes.
 */
internal fun BakeNativeRootView.imeOwnerBelow30(): View? = when {
    !isFloatingSheetOnTop() -> imeOverlay() ?: this
    imeState.below30.pageKeepsKeyboard -> this
    else -> null
}

/** The keyboard over the root's window, or over the dialog on top of it. Says in [ImeBelow30State.question] how sure it is. */
internal fun BakeNativeRootView.readImeBelow30(): Int {
    val state = imeState.below30
    state.question.sure()
    state.isInset = false
    val view = imeOwnerBelow30() ?: return 0
    val insets = view.rootWindowInsets ?: return 0
    val window = view.rootView
    @Suppress("DEPRECATION")
    val systemPx = insets.systemWindowInsetBottom
    @Suppress("DEPRECATION")
    val stablePx = insets.stableInsetBottom
    if (systemPx > stablePx) {
        state.isInset = true
        return systemPx
    }
    val imeWindow = BakeImeWindow.of(window)
    // Without a text editor no keyboard comes up, but an open one still has to be seen leaving. While another
    // window has the focus, for example a dialog of the host, the keyboard can be there for its field. With adjustNothing
    // this window hears nothing of it. A hidden bar is let through for one that Android has switched to adjustPan: from reading.
    val canHear = !window.hasWindowFocus() && (systemPx < stablePx || imeWindow?.isToldNothing() != true)
    if (imeBottomInsetPx == 0 && !canHear && window.findFocus()?.onCheckIsTextEditor() != true) return 0
    // Its first layout comes here again.
    if (imeWindow?.isPending == true) return imeBottomInsetPx
    window.getLocationOnScreen(state.location)
    val bottomPx = state.location[1] + window.height
    val extra = imeWindow?.view
    if (extra != null) return readFromExtraWindow(extra, window, bottomPx, systemPx, stablePx)
    val visiblePx = state.visibleBottom.of(window)
    val readPx = imeBottomBelow30(systemPx, stablePx, bottomPx, visiblePx)
    // The same as the page knows, and nobody has seen anything else, or what they saw has gone and the two ends agree again.
    val isKnown = readPx == imeBottomInsetPx && (!state.question.isOpen || visiblePx == bottomPx - systemPx)
    val hasLeft = readPx == 0 && state.wasInset
    if (!isKnown && !hasLeft) state.question.unsure(1, visiblePx, bottomPx, systemPx, stablePx)
    return readPx
}

/**
 * The two windows agree on the frame when both end where the system says that they do, so only the keyboard is between
 * them. While the screen turns or is split one of them still has its old size.
 */
private fun BakeNativeRootView.readFromExtraWindow(extra: View, window: View, bottomPx: Int, systemPx: Int, stablePx: Int): Int {
    val state = imeState.below30
    val extraVisiblePx = state.visibleBottom.of(extra)
    val visiblePx = state.visibleBottom.of(window)
    extra.getLocationOnScreen(state.location)
    val extraBottomPx = state.location[1] + extra.height
    val readPx = imeBottomFromExtraWindow(bottomPx, systemPx, stablePx, extraBottomPx, extraVisiblePx)
    val agree = visiblePx == bottomPx - systemPx && extraBottomPx == visiblePx
    // The two were read one after the other, so a change needs a second reading also when they agree.
    val isKnown = readPx == imeBottomInsetPx && !state.question.isOpen
    if (isPageBehind(bottomPx, systemPx, visiblePx, extraVisiblePx)) {
        // It is told soon. If not, the last question goes to its window.
        val last = window.takeIf { mayLayOutHost(it) }
        state.question.unsure(if (last == null) FOLLOW_UPS else FOLLOW_UPS + 1, visiblePx, extraVisiblePx, bottomPx - systemPx, extraBottomPx, last)
    } else if (!agree || !isKnown) {
        state.question.unsure(if (agree) 1 else FOLLOW_UPS, visiblePx, extraVisiblePx, bottomPx - systemPx, extraBottomPx)
    }
    return readPx
}

private const val FOLLOW_UPS = 2

/**
 * One movement for each change of the keyboard or of what it covers. [BakeNativeRootView.imeBottomInsetPx] has the
 * final height at once, so Back and `isVisible` do not wait for the movement. A reading that is not sure waits for
 * [ImeQuestion]. [laidOut] is the window that was laid out. Without one the page did not see the keyboard move, so it is
 * told only the end.
 */
internal fun BakeNativeRootView.reportImeBelow30(laidOut: View?) {
    val state = imeState.below30
    val question = state.question
    val previousPx = imeBottomInsetPx
    val nextPx = readImeBelow30()
    // The window of the host is left alone while there is one of ours to ask.
    val window = (imeOwnerBelow30() ?: this).rootView
    val ask = BakeImeWindow.of(window)?.view ?: window
    when (question.next(laidOut, ask)) {
        ImeQuestion.Next.WAIT -> return
        ImeQuestion.Next.ASK -> {
            // A question that nobody heard has no answer.
            if (question.isLast) {
                val host = state.hostLayout ?: BakeImeHostLayout(this).also { state.hostLayout = it }
                host.ask(window)
            } else if (!state.layOutAgain(ask)) {
                question.close()
            }
            return
        }
        ImeQuestion.Next.TELL -> Unit
    }
    val animate = laidOut != null && question.moves
    question.close()
    val isUnsettled = state.motion?.isUnsettled == true
    if (previousPx == 0 && nextPx == 0 && !isUnsettled) return
    imeBottomInsetPx = nextPx
    state.wasInset = state.isInset
    val overlap = computeImeOverlapPx()
    if (nextPx == previousPx && overlap == state.overlapPx && !isUnsettled) return
    state.overlapPx = overlap
    val motion = state.motion ?: BakeImeMotion(this).also { state.motion = it }
    // When only the root has moved, the keyboard has not, so it is told the new part at once.
    val moves = nextPx != previousPx || motion.isRunning
    if (animate && moves && state.animationsAreOn()) motion.start(overlap, nextPx > 0) else motion.settle(overlap, nextPx > 0)
}

/**
 * The root rests at another place, and the keyboard has not moved. The page hears how much it covers there. A movement
 * that still runs gets that as its aim, so the page hears one end.
 */
internal fun BakeNativeRootView.reportMovedRootBelow30() {
    val state = imeState.below30
    // Without one the page never heard of a keyboard.
    val motion = state.motion ?: return
    val overlap = computeImeOverlapPx()
    if (overlap == state.overlapPx) return
    state.overlapPx = overlap
    val open = imeBottomInsetPx > 0
    if (motion.isRunning) motion.start(overlap, open) else motion.settle(overlap, open)
}
