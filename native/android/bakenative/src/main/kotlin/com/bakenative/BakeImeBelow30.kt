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

    /** The last reading compares the visible frame with a size that can be older. See [SystemVisibleBottom]. */
    var isUncertain = false
    var visiblePx = 0

    /** The last reading is the system inset, which comes in one message with the size. */
    var isInset = false

    /** The page was told that one. When the keyboard leaves the inset it has gone, and nothing has to be asked again. */
    var wasInset = false

    /**
     * An uncertain change that was read before [layOutAgain], the end of the visible frame then, and the window it was
     * read in. While a split is dragged at one speed the change can be the same twice, but never the frame.
     */
    var askedPx = 0
    var askedVisiblePx = 0
    var askedIn: View? = null
    var askedToMove = true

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

    fun forgetQuestion() {
        askedIn = null
        askedToMove = true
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
        if (view.isLaidOut && isOnTop) root.reportImeBelow30(afterLayout = false)
    }

    fun stop() {
        observed?.let { if (it.isAlive) it.removeOnGlobalLayoutListener(this) }
        observed = null
        root.imeState.below30.run {
            motion?.stop()
            forgetQuestion()
        }
        // Closing it must not come back here.
        val left = imeWindow ?: return
        imeWindow = null
        left.remove(this)
    }

    override fun onViewAttachedToWindow(v: View) = start()

    override fun onViewDetachedFromWindow(v: View) = stop()

    override fun onGlobalLayout() {
        if (isOnTop) root.reportImeBelow30()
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

/** The keyboard over the root's window, or over the dialog on top of it. Says in [ImeBelow30State.isUncertain] how sure it is. */
internal fun BakeNativeRootView.readImeBelow30(): Int {
    val state = imeState.below30
    state.isUncertain = false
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
    // window has the focus, for example a dialog of the host, the keyboard can be there for its field.
    if (imeBottomInsetPx == 0 && window.hasWindowFocus() && window.findFocus()?.onCheckIsTextEditor() != true) return 0
    if (imeWindow?.isPending == true) return imeBottomInsetPx
    val extra = imeWindow?.view
    val visiblePx = state.visibleBottom.of(extra ?: window)
    window.getLocationOnScreen(state.location)
    val readPx = imeBottomBelow30(systemPx, stablePx, state.location[1] + window.height, visiblePx)
    if (readPx == imeBottomInsetPx) return readPx
    if (extra == null) {
        state.isUncertain = readPx > 0 || !state.wasInset
        state.visiblePx = visiblePx
        return readPx
    }
    // Both windows have the same display frame. With adjustNothing the visible frame of this one ends at the system
    // inset, so together they give the frame's end, and only what the extra window was told is left of the difference.
    val frameBottomPx = state.visibleBottom.of(window) + systemPx
    // The frame has changed between the two answers. Its new size lays both windows out once more.
    if (state.visibleBottom.of(extra) != visiblePx) return imeBottomInsetPx
    @Suppress("DEPRECATION")
    val extraStablePx = extra.rootWindowInsets?.stableInsetBottom ?: stablePx
    return imeBottomBelow30(0, extraStablePx, frameBottomPx, visiblePx)
}

/**
 * One movement for each change of the keyboard or of what it covers. [BakeNativeRootView.imeBottomInsetPx] has the
 * final height at once, so Back and `isVisible` do not wait for the movement. An uncertain change waits for one more
 * layout of the window and counts when it is still the same there. Without [afterLayout] the page did not see the
 * keyboard move, so it is told only the end.
 */
internal fun BakeNativeRootView.reportImeBelow30(afterLayout: Boolean = true) {
    val state = imeState.below30
    val previousPx = imeBottomInsetPx
    val nextPx = readImeBelow30()
    var animate = afterLayout
    if (state.isUncertain) {
        val window = (imeOwnerBelow30() ?: this).rootView
        val isAnswer = afterLayout && state.askedPx == nextPx && state.askedVisiblePx == state.visiblePx && state.askedIn === window
        if (!isAnswer) {
            if (!afterLayout) state.askedToMove = false
            state.askedPx = nextPx
            state.askedVisiblePx = state.visiblePx
            state.askedIn = window
            // A question that nobody heard has no answer, and the next change must not be taken for it.
            if (!state.layOutAgain(window)) state.forgetQuestion()
            return
        }
        animate = state.askedToMove
    }
    state.forgetQuestion()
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
