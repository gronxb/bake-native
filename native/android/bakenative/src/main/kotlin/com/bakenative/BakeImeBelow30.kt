package com.bakenative

import android.graphics.Rect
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

/** Asks the system process, so it is not for every layout. */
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
    val location = IntArray(2)
    var overlapPx = 0
}

/**
 * Follows the keyboard over the window of [view] below API 30, which has no insets for the keyboard and no
 * animation of them. Whatever tells a window about the keyboard there also lays it out. The root has one
 * while it is visible, and each of its dialogs has one, because a dialog is a window of its own.
 */
internal class BakeImeWatcher(val root: BakeNativeRootView, private val view: View) :
    ViewTreeObserver.OnGlobalLayoutListener, View.OnAttachStateChangeListener {
    private var observed: ViewTreeObserver? = null
    private var imeWindow: BakeImeWindow? = null

    val isWatching: Boolean get() = observed != null

    /** The dialog on top has the keyboard, else the root. */
    val isOnTop: Boolean get() = view === (root.imeOverlay() ?: root)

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
        if (view.isLaidOut) onGlobalLayout()
    }

    fun stop() {
        observed?.let { if (it.isAlive) it.removeOnGlobalLayoutListener(this) }
        observed = null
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

/** The keyboard over the root's window, or over the dialog on top of it. */
internal fun BakeNativeRootView.readImeBelow30(): Int {
    val view = imeOverlay() ?: this
    val insets = view.rootWindowInsets ?: return 0
    val window = view.rootView
    @Suppress("DEPRECATION")
    val systemPx = insets.systemWindowInsetBottom
    @Suppress("DEPRECATION")
    val stablePx = insets.stableInsetBottom
    val state = imeState.below30
    val imeWindow = BakeImeWindow.of(window)
    // Without a text editor no keyboard comes up, but an open one still has to be seen leaving.
    val visiblePx = when {
        systemPx > stablePx -> 0
        imeBottomInsetPx == 0 && window.findFocus()?.onCheckIsTextEditor() != true -> return 0
        imeWindow?.isPending == true -> return imeBottomInsetPx
        else -> state.visibleBottom.of(imeWindow?.view ?: window)
    }
    window.getLocationOnScreen(state.location)
    return imeBottomBelow30(systemPx, stablePx, state.location[1] + window.height, visiblePx)
}

/** One event for each change of the keyboard or of what it covers, with the final height. */
internal fun BakeNativeRootView.reportImeBelow30() {
    val state = imeState.below30
    val previousPx = imeBottomInsetPx
    val nextPx = readImeBelow30()
    if (previousPx == 0 && nextPx == 0) return
    imeBottomInsetPx = nextPx
    val overlap = computeImeOverlapPx()
    if (nextPx == previousPx && overlap == state.overlapPx) return
    state.overlapPx = overlap
    val open = nextPx > 0
    emitKeyboardEvent(
        state = if (open) "didShow" else "didHide",
        overlapPx = overlap,
        targetOverlapPx = overlap,
        progress = if (open) 1f else 0f,
    )
}
