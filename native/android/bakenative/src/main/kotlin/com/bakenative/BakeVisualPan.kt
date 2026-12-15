package com.bakenative

import kotlin.math.abs

/**
 * A drag pans the visual viewport while the soft keyboard covers the page.
 *
 * Chromium (`interactive-widget=resizes-visual`, its default) shrinks only the visual viewport
 * under a soft keyboard. A drag scrolls the innermost scroller that can move, and past those it
 * pans the visual viewport over the layout viewport, even while the page itself is locked (a
 * modal's `overflow: hidden` body). So a button of a fixed Dialog that the keyboard covers can be
 * dragged above it.
 *
 * Pans are px, `0` or below: the page is drawn that far up. `coveredPx` is how much of the page
 * the keyboard covers: the visual viewport pans at most that far.
 */
internal fun dragVisualPan(startPanPx: Float, dyPx: Float, coveredPx: Int): Float =
    (startPanPx + dyPx).coerceIn(-coveredPx.coerceAtLeast(0).toFloat(), 0f)

/** Whether a vertical drag from `startPanPx` by `dyPx` would move the pan at all. */
internal fun visualPanHasRoom(startPanPx: Float, dyPx: Float, coveredPx: Int): Boolean =
    dragVisualPan(startPanPx, dyPx, coveredPx) != startPanPx

/** A press that may become a vertical drag: past the touch slop, more vertical than horizontal. */
internal class BakeVerticalDrag(private val slopPx: Float) {
    var downX = 0f
        private set
    var downY = 0f
        private set

    fun down(x: Float, y: Float) {
        downX = x
        downY = y
    }

    /** Whether the finger at `(x, y)` makes the press a vertical drag. */
    fun isVertical(x: Float, y: Float): Boolean {
        val dy = abs(y - downY)
        return dy > slopPx && dy > abs(x - downX)
    }
}
