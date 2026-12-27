package com.bakenative

import kotlin.math.abs

/**
 * What the offset still owes to rows that got their height during a layout, which cannot scroll. The layout itself
 * holds the rows on one side. Other layouts can run before the shift is paid, so it is a distance and no offset.
 */
internal class BakeListOwedShift {
    private var moved = 0f
    private var shift = 0f
    private var isOwed = false

    /** A row moved the offset by [delta], and [rest] of that is not in the layout. True when nothing was owed before. */
    fun add(delta: Float, rest: Float): Boolean {
        moved += abs(delta)
        shift += rest
        val isFirst = !isOwed
        isOwed = true
        return isFirst
    }

    /** [scroll] gets how far rows moved the offset in all, and the shift that is left to do. */
    inline fun pay(scroll: (Float, Float) -> Unit) {
        val all = moved
        val rest = shift
        moved = 0f
        shift = 0f
        isOwed = false
        scroll(all, rest)
    }
}
