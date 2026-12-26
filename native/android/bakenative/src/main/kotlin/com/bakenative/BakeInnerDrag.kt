package com.bakenative

import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import kotlin.math.abs

/**
 * Whether a scroller inside [owner] takes the drag of the finger that is down, as in Chromium: the innermost one that
 * can still move along the larger part of the drag, and it keeps the gesture until the finger lifts.
 *
 * Android asks the outer views first, so each scroller of ours asks this before it takes a drag for itself.
 */
internal class BakeInnerDrag(private val owner: ViewGroup) {
    private val touchSlop = ViewConfiguration.get(owner.context).scaledTouchSlop
    private var under: View? = null
    private var downX = 0f
    private var downY = 0f
    private var taken = false

    /** A finger went down at `(x, y)` in [owner], on [under], the innermost view there. */
    fun down(x: Float, y: Float, under: View?) {
        downX = x
        downY = y
        this.under = under
        taken = false
    }

    /** The finger is at `(x, y)` now. True from the move on with which a scroller inside takes the drag. */
    fun takes(x: Float, y: Float): Boolean {
        if (taken) return true
        val dx = x - downX
        val dy = y - downY
        val axis = BakeScrollMath.dragAxis(abs(dx), abs(dy), touchSlop)
        if (axis == BakeDragAxis.NONE) return false
        val horizontal = axis == BakeDragAxis.HORIZONTAL
        val direction = BakeScrollMath.scrollDirection(if (horizontal) dx else dy)
        taken = BakeScrollMath.anyOnTheWayOut<View>(under, owner, { it.parent as? View }) {
            it.canFollowDrag(horizontal, direction)
        }
        return taken
    }

    fun end() {
        under = null
        taken = false
    }
}

/** Whether this view scrolls with a finger and has something left to show in [direction]. */
private fun View.canFollowDrag(horizontal: Boolean, direction: Int): Boolean {
    val followsFinger = when (this) {
        is BakeScroll -> !scrollLocked
        is BakeRecyclerList -> true
        // A field with one line says that it can scroll when its line is higher than its box.
        is BakeTextInput -> isMultiline && isEnabled
        else -> false
    }
    if (!followsFinger) return false
    return if (horizontal) canScrollHorizontally(direction) else canScrollVertically(direction)
}
