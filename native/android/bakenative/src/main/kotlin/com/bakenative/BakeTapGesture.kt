package com.bakenative

import kotlin.math.abs

/**
 * Whether a touch on a scrim is still a tap. On the web a touch is a `click` only when it is a
 * tap: a finger that travels past the touch slop is a drag (a scroll attempt, a swipe) and its
 * release clicks nothing, so a drag on a popover's `::backdrop` does not light-dismiss it. The
 * scrim views (`BakeOverlayScrimView`, `BakeDecorOuterScrimView`) close their popover on a
 * release only when this calls the touch a tap.
 */
internal class BakeTapGesture(private val slopPx: Float) {
    private var downX = 0f
    private var downY = 0f

    /** Whether the current touch moved past the slop since it went down. */
    var dragged = false
        private set

    /** The finger went down at screen `(x, y)` px. */
    fun down(x: Float, y: Float) {
        downX = x
        downY = y
        dragged = false
    }

    /** The finger is at screen `(x, y)` px: whether the touch is a drag from now on. */
    fun move(x: Float, y: Float): Boolean {
        if (!dragged && (abs(x - downX) > slopPx || abs(y - downY) > slopPx)) dragged = true
        return dragged
    }
}

/**
 * Tracks whether a single-finger touch sequence on a pointer-only view (a view with
 * [HANDLER_POINTER] and without [HANDLER_PRESS]) qualifies as a tap that should still invoke
 * the nearest pressable ancestor on lift, matching Web, iOS, and desktop hosts.
 */
internal class PointerTapTracker(slopPx: Float) {
    private val tap = BakeTapGesture(slopPx)
    private var active = false
    private var pointerId = -1

    fun onDown(pointerId: Int, rawX: Float, rawY: Float) {
        this.pointerId = pointerId
        active = true
        tap.down(rawX, rawY)
    }

    fun onSecondaryPointerDown() {
        active = false
    }

    fun onMove(pointerId: Int, rawX: Float, rawY: Float) {
        if (!active || pointerId != this.pointerId) return
        if (tap.move(rawX, rawY)) {
            active = false
        }
    }

    fun onUp(pointerId: Int, rawX: Float, rawY: Float): Boolean {
        val wasActive = active && pointerId == this.pointerId
        active = false
        this.pointerId = -1
        if (!wasActive) return false
        return !tap.move(rawX, rawY)
    }

    fun onCancel() {
        active = false
        pointerId = -1
    }
}

internal fun isPointInBounds(x: Float, y: Float, width: Int, height: Int): Boolean =
    x >= 0f && x < width && y >= 0f && y < height
