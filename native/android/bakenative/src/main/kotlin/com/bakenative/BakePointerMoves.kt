package com.bakenative

/**
 * Which touch moves are `pointermove`s. On the web a pointer fires `pointermove` only when its
 * position changes (Pointer Events: coordinates, pressure, tilt or buttons); Android repeats
 * `ACTION_MOVE` for a finger held still. A page that cancels a long press on `pointermove` (Radix's
 * context menu) would never see the press last.
 */
internal class BakePointerMoves {
    private val last = HashMap<Int, Long>()

    /** Pointer `id` went down at viewport `(x, y)`. */
    fun down(id: Int, x: Float, y: Float) {
        last[id] = pack(x, y)
    }

    /** Pointer `id` is at viewport `(x, y)`: whether that is a move the page hears. */
    fun moved(id: Int, x: Float, y: Float): Boolean {
        val at = pack(x, y)
        if (last.put(id, at) == at) return false
        return true
    }

    /** Pointer `id` went up or was cancelled. */
    fun ended(id: Int) {
        last.remove(id)
    }

    private fun pack(x: Float, y: Float): Long =
        (x.toRawBits().toLong() shl 32) or (y.toRawBits().toLong() and 0xffffffffL)
}
