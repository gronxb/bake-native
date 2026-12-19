package com.bakenative

/**
 * The page observes the primary contact even when no JS listener exists. Once a drag cancels
 * activation, a second finger or a return inside the original box cannot reactivate the press.
 */
internal class BakeActivePress(
    slopPx: Int,
    private val update: (xDp: Float, yDp: Float, down: Boolean) -> Boolean,
) {
    private val drag = BakeTapOutsideTracker(slopPx)
    private var primary: Int? = null

    fun down(id: Int, rawX: Float, rawY: Float, xDp: Float, yDp: Float): Boolean {
        clear()
        if (!update(xDp, yDp, true)) return false
        primary = id
        drag.onDown(rawX, rawY)
        return true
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
        update(0f, 0f, false)
    }
}
