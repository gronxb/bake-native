package com.bakenative

import kotlin.math.roundToInt

/** The border and padding of a `<List>` on each side, dp, as the core resolved them, and the view padding they give. */
internal class BakeListInsets {
    var top = 0f
        private set
    var right = 0f
        private set
    var bottom = 0f
        private set
    var left = 0f
        private set

    /** Whether a side changed. */
    fun set(topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float): Boolean {
        if (top == topDp && right == rightDp && bottom == bottomDp && left == leftDp) return false
        top = topDp
        right = rightDp
        bottom = bottomDp
        left = leftDp
        return true
    }

    /** The two sides along the scroll axis go to [metrics]. */
    fun setAlong(metrics: BakeListMetrics, horizontal: Boolean) =
        if (horizontal) metrics.setInsets(left, right) else metrics.setInsets(top, bottom)

    /**
     * The view padding, px: the insets, where [leadDp] (the start inset with the free space of a short list at the
     * end) takes the place of the start inset.
     */
    inline fun padding(leadDp: Float, horizontal: Boolean, density: Float, set: (Int, Int, Int, Int) -> Unit) = set(
        px(if (horizontal) leadDp else left, density),
        px(if (horizontal) top else leadDp, density),
        px(right, density),
        px(bottom, density),
    )

    fun px(dp: Float, density: Float): Int = (dp * density).roundToInt().coerceAtLeast(0)
}
