package com.bakenative

import android.animation.ValueAnimator
import android.view.View
import android.view.ViewTreeObserver

/** The movement of the keyboard where the system tells only its final height. */
internal class ImeMovement {
    var animationsAreOn: () -> Boolean = ValueAnimator::areAnimatorsEnabled

    /** What the page was told last, or is on its way to. */
    var overlapPx = 0
    var motion: BakeImeMotion? = null
}

/**
 * How far Android has moved the content of this view's window up, so that the keyboard does not cover the focused field
 * (adjustPan). It moves while it is drawn, without a layout. [at] is an array to use, so that nothing is allocated.
 */
internal fun View.windowPanPx(at: IntArray): Int {
    rootView.getLocationInWindow(at)
    return -at[1]
}

/** The part of the overlap with a keyboard of [imePx] that the pan of now has already taken away. */
internal fun BakeNativeRootView.imePanPx(imePx: Int = imeBottomInsetPx): Int =
    computeImeOverlapPx(imePx) - computeImeOverlapPx(imePx, afterPan = true)

/** The keyboard is [nextPx] high now, or still has to reach what the page was told. One movement for each change. */
internal fun BakeNativeRootView.reportKeyboardHeight(previousPx: Int, nextPx: Int, animate: Boolean) {
    val movement = imeState.movement
    val isOpen = nextPx > 0
    imeBottomInsetPx = nextPx
    val overlap = computeImeOverlapPx()
    if (nextPx == previousPx && overlap == movement.overlapPx && movement.motion?.isUnsettled != true) return
    movement.overlapPx = overlap
    val motion = movement.motion ?: BakeImeMotion(this).also { movement.motion = it }
    motion.standsAt(imeState.toldOverlapPx, previousPx > 0)
    // When only the root has moved, the keyboard has not, so it is told the new part at once.
    val moves = nextPx != previousPx || motion.isRunning
    val highestPx = maxOf(previousPx, nextPx)
    if (animate && moves && movement.animationsAreOn()) motion.start(overlap, isOpen, highestPx) else motion.settle(overlap, isOpen, highestPx)
}

/**
 * A keyboard that opened while the root still moved covers another part of it at rest. During an
 * animation of the keyboard nothing is said here: its last event reads the place itself. A movement of ours gets
 * the new part as its aim, so the page hears one end.
 */
internal fun BakeNativeRootView.reportKeyboardAtRest() {
    if (imeState.imeInsetsGate.isAnimating) return
    if (imeBottomInsetPx <= 0 && imeState.toldOverlapPx <= 0) return
    val overlap = computeImeOverlapPx()
    val open = overlap > 0 || imeBottomInsetPx > 0
    val movement = imeState.movement
    val motion = movement.motion
    if (motion?.isRunning == true) {
        if (overlap == movement.overlapPx) return
        movement.overlapPx = overlap
        motion.start(overlap, open, imeBottomInsetPx)
        return
    }
    if (overlap == imeState.toldOverlapPx) return
    movement.overlapPx = overlap
    if (motion != null) {
        motion.settle(overlap, open, imeBottomInsetPx)
    } else {
        emitKeyboardEvent(if (open) "didShow" else "didHide", overlap, progress = if (open) 1f else 0f)
    }
}

/**
 * Follows the keyboard over the window of [view] from API 30 on. The window's own insets always say how high the
 * keyboard is. But a window that keeps clear of the bars itself, or a host that uses up the insets, passes neither them
 * nor their animation on to the root. Each opening and closing lays the window out, so that is when they are read.
 * Where the system's animation does reach the root, that one reports, and nothing is said here.
 */
internal class BakeImeInsetWatcher(private val root: BakeNativeRootView, private val view: View) :
    ViewTreeObserver.OnGlobalLayoutListener, View.OnAttachStateChangeListener {
    private var observed: ViewTreeObserver? = null

    fun start() {
        if (observed != null) return
        observed = view.viewTreeObserver.also { it.addOnGlobalLayoutListener(this) }
        // The keyboard may have come or gone while nobody watched.
        if (view.isLaidOut) read(animate = false)
    }

    fun stop() {
        observed?.let { if (it.isAlive) it.removeOnGlobalLayoutListener(this) }
        observed = null
        root.imeState.movement.motion?.stop()
    }

    override fun onViewAttachedToWindow(v: View) = start()

    override fun onViewDetachedFromWindow(v: View) = stop()

    override fun onGlobalLayout() = read(animate = true)

    /** For each layout of the window, also after our own commits: without a change it compares two numbers. */
    private fun read(animate: Boolean) {
        if (view !== (root.imeOverlay() ?: root)) return
        val gate = root.imeState.imeInsetsGate
        if (gate.isAnimating) return
        val previousPx = root.imeBottomInsetPx
        val nextPx = view.windowImeBottomPx()
        if (nextPx == previousPx && root.imeState.movement.motion?.isUnsettled != true) return
        if (!gate.end(currentPx = nextPx) && root.imeState.movement.motion?.isUnsettled != true) {
            // The page was told this height last. Only an animation without a start had changed the number in between.
            root.imeBottomInsetPx = nextPx
            return root.reportKeyboardAtRest()
        }
        root.reportKeyboardHeight(previousPx, nextPx, animate)
    }
}
