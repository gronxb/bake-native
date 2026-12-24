package com.bakenative

/** The steps of `DocCore::touch_step` that a finger causes. A null surface cancels the touch. */
internal enum class BakePressSurface(val code: Int) { PAGE(1), MODAL(2), SHEET(3), RELEASE(4) }

/**
 * The page observes the primary contact even when no JS listener exists. Once a drag cancels
 * activation, a second finger or a return inside the original box cannot reactivate the press.
 */
internal class BakeActivePress(
    slopPx: Int,
    private val commit: () -> Unit,
    /** Sends what [update] reported, after the commit. */
    private val tell: () -> Unit = {},
    private val update: (xDp: Float, yDp: Float, surface: BakePressSurface?) -> Boolean,
) {
    private val drag = BakeTapOutsideTracker(slopPx)
    private var primary: Int? = null
    private var pending = false
    private var owner: BakePressSurface? = null
    /** Sees each event before and after the views do. Null where a test drives the press alone. */
    var stream: BakeTouchStream? = null

    fun down(id: Int, rawX: Float, rawY: Float, xDp: Float, yDp: Float, surface: BakePressSurface = BakePressSurface.PAGE): Boolean {
        clear()
        owner = surface
        // Unmatched presses still have live state: a pointerdown listener may add a class.
        pending = update(xDp, yDp, surface)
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

    fun tellDown() = tell()

    fun move(rawX: Float, rawY: Float) {
        if (primary != null && drag.onMove(rawX, rawY)) clear()
    }

    fun up(id: Int) {
        if (id == primary) clear()
    }

    fun owns(surface: BakePressSurface) = owner == surface

    fun release(id: Int, rawX: Float, rawY: Float, xDp: Float, yDp: Float) {
        if (primary != id) return
        if (drag.onMove(rawX, rawY)) return clear()
        primary = null
        owner = null
        pending = false
        if (update(xDp, yDp, BakePressSurface.RELEASE)) commit()
        tell()
    }

    fun clear() {
        if (primary == null) return
        primary = null
        owner = null
        pending = false
        if (update(0f, 0f, null)) commit()
        tell()
    }
}
