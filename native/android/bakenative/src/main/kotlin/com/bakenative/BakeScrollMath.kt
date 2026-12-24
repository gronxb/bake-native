package com.bakenative

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal enum class BakeDragAxis {
    NONE,
    HORIZONTAL,
    VERTICAL,
}

/**
 * Pure scroll gesture math: `touch-action` allowed-axis masks, nested drag consumption,
 * axis locking, offset clamping, and fling velocity thresholding.
 */
internal object BakeScrollMath {
    fun touchActionAllowedAxes(mask: Int): Int = when {
        (mask and HANDLER_TOUCH_ACTION_NONE) != 0 -> 0
        else -> {
            val px = (mask and HANDLER_TOUCH_ACTION_PAN_X) != 0
            val py = (mask and HANDLER_TOUCH_ACTION_PAN_Y) != 0
            when {
                px && py -> 3
                px -> 1
                py -> 2
                else -> 3
            }
        }
    }

    fun canConsumeDrag(
        scrollLocked: Boolean,
        offset: Int,
        maxScroll: Int,
        delta: Float,
    ): Boolean {
        if (scrollLocked) return false
        return if (delta > 0f) offset > 0 else offset < maxScroll
    }

    fun decideDragAxis(
        adx: Float,
        ady: Float,
        touchSlop: Int,
        canScrollH: Boolean,
        canScrollV: Boolean,
    ): BakeDragAxis {
        if (canScrollH && adx > touchSlop && (!canScrollV || adx > ady)) {
            return BakeDragAxis.HORIZONTAL
        }
        if (canScrollV && ady > touchSlop) {
            return BakeDragAxis.VERTICAL
        }
        return BakeDragAxis.NONE
    }

    fun clampScrollOffset(offset: Int, maxScroll: Int): Int =
        offset.coerceIn(0, max(0, maxScroll))

    /**
     * The smallest scroll that shows `start..end` in the box, as far as it fits. 0 when the box shows it, or nothing else.
     *
     * This is `nearest` of CSSOM View, for a range that can be larger than the box, and a page that must not move without need.
     * Two other rules differ on purpose: `reveal_delta` in bake-core's `keyboard.rs` (`KeyboardAwareScrollView`) puts the end
     * of a larger field above the keyboard, and the one in bake-host-gpui's `a11y_scroll.rs` (a screen reader's request)
     * centres what does not show.
     */
    fun revealDelta(start: Int, end: Int, boxStart: Int, boxEnd: Int): Int = when {
        start > boxStart && end > boxEnd -> min(start - boxStart, end - boxEnd)
        start < boxStart && end < boxEnd -> max(start - boxStart, end - boxEnd)
        else -> 0
    }

    fun computeFlingVelocity(
        dragHorizontal: Boolean,
        vx: Float,
        vy: Float,
        minFlingVelocity: Int,
    ): Pair<Int, Int> {
        val flingX = if (dragHorizontal && abs(vx) >= minFlingVelocity) (-vx).roundToInt() else 0
        val flingY = if (!dragHorizontal && abs(vy) >= minFlingVelocity) (-vy).roundToInt() else 0
        return flingX to flingY
    }
}
