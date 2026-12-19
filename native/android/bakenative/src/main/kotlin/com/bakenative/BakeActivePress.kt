package com.bakenative

/**
 * The page observes the primary contact even when no JS listener exists. Once a drag cancels
 * activation, a second finger or a return inside the original box cannot reactivate the press.
 */
internal class BakeActivePress(
    slopPx: Int,
    private val commit: () -> Unit,
    private val update: (xDp: Float, yDp: Float, down: Boolean) -> Boolean,
) {
    private val drag = BakeTapOutsideTracker(slopPx)
    private var primary: Int? = null
    private var pending = false

    fun down(id: Int, rawX: Float, rawY: Float, xDp: Float, yDp: Float): Boolean {
        clear()
        // Unmatched presses still have live state: a pointerdown listener may add a class.
        pending = update(xDp, yDp, true)
        primary = id
        drag.onDown(rawX, rawY)
        return pending
    }

    // Allow Android to choose the original target before :active can resize or hide it.
    // Flush before its pointerdown listener, or after native dispatch for CSS-only presses.
    fun flushDown() {
        if (!pending) return
        pending = false
        commit()
    }

    fun move(rawX: Float, rawY: Float) {
        if (primary != null && drag.onMove(rawX, rawY)) clear()
    }

    fun up(id: Int) {
        if (id == primary) clear()
    }

    fun clear() {
        if (primary == null) return
        primary = null
        pending = false
        if (update(0f, 0f, false)) commit()
    }
}
