package com.bakenative

import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The box that the core gave a list on its page, in pixels, and what that is in dp. Also how a length of its content
 * becomes pixels. [horizontal] says along which of its two sides the list scrolls.
 */
internal class BakeListFrame(private val density: Float) : BakeListBox {
    var left = 0
        private set
    var top = 0
        private set
    var right = 0
        private set
    var bottom = 0
        private set
    override var horizontal = false
    override val edges = BakeListEdges()

    val width: Int get() = right - left
    val height: Int get() = bottom - top
    val hasSize: Boolean get() = width > 0 && height > 0
    override val widthDp: Float get() = max(0, width).toFloat() / density
    override val heightDp: Float get() = max(0, height).toFloat() / density

    /** The side of the scrollport along which the list scrolls. The scrollport is the padding box. */
    val alongDp: Float get() = max(0f, (if (horizontal) widthDp else heightDp) - edges.borders(horizontal))

    /** Whether a point is on the border. It counts in px from the outer corner of the list. */
    fun isOnBorder(x: Float, y: Float): Boolean =
        x < px(edges.borderLeft) || y < px(edges.borderTop) ||
            x >= width - px(edges.borderRight) || y >= height - px(edges.borderBottom)

    private fun isAt(l: Int, t: Int, r: Int, b: Int): Boolean = left == l && top == t && right == r && bottom == b

    /** Whether that is another box than before. */
    fun set(l: Int, t: Int, r: Int, b: Int): Boolean {
        val changed = !isAt(l, t, r, b)
        left = l
        top = t
        right = r
        bottom = b
        return changed
    }

    fun px(dp: Float): Int = (dp * density).roundToInt()

    fun dp(px: Int): Float = px.toFloat() / density

    /** The pixels of a row that is [extentDp] high: a row with a height has one at least. */
    fun rowPx(extentDp: Float): Int = if (extentDp > 0f) max(1, px(extentDp)) else 0
}
