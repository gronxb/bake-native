package com.bakenative

import androidx.recyclerview.widget.RecyclerView

/**
 * Where a RecyclerView stands, as an offset in the content (dp), and how it gets to another one. RecyclerView knows only
 * the places of the rows that are laid out, so the offset comes from the first one in view and from [metrics].
 */
internal class BakeListPosition(
    private val list: RecyclerView,
    private val layout: BakeListLayoutManager,
    private val metrics: BakeListMetrics,
    private val frame: BakeListFrame,
) {
    /**
     * The offset now. Without a layout it is the one that the list is about to have. The rows on the screen do not say it
     * while the box or the padding is new and they are still at their old places.
     */
    fun offsetDp(): Float = if (metrics.waitsForRows) metrics.currentScrollOffsetDp else laidOutOr(metrics.currentScrollOffsetDp)

    fun laidOutOr(other: Float): Float = laidOutDp().orIfNaN(other)

    /** The offset that the rows on the screen say, NaN when none is laid out. */
    fun laidOutDp(): Float {
        if (metrics.itemCount <= 0) return 0f
        val first = layout.firstInView() ?: return Float.NaN
        val position = list.getChildAdapterPosition(first)
        if (position == RecyclerView.NO_POSITION) return Float.NaN
        val start = if (frame.horizontal) first.left else first.top
        return metrics.scrollOffsetFromFirstVisible(position, frame.dp(start - borderPx()))
    }

    /** The next layout puts the rows at [offsetDp]. */
    fun layOutAt(offsetDp: Float) {
        val target = metrics.positionForScrollOffset(offsetDp) ?: return
        // From the start of the content in whole pixels, as the padding of the view is.
        val pad = metrics.topPadDp()
        val offset = frame.px(target.offsetFromPaddingDp + pad) - frame.px(pad)
        layout.scrollToPositionWithOffset(target.adapterPosition, offset)
    }

    /** The room around the rows, as the padding of the view: border, padding and the free space of a short list. */
    fun pad() {
        val across = frame.horizontal
        val edges = frame.edges
        val start = borderPx() + frame.px(metrics.topPadDp()).coerceAtLeast(0)
        val end = frame.px(edges.afterRows(across))
        val before = frame.px(edges.beforeRows(!across))
        val after = frame.px(edges.afterRows(!across))
        val left = if (across) start else before
        val top = if (across) before else start
        val right = if (across) end else after
        val bottom = if (across) after else end
        val none = left == 0 && top == 0 && right == 0 && bottom == 0
        if (list.clipToPadding != none) list.clipToPadding = none
        if (list.paddingLeft != left || list.paddingTop != top || list.paddingRight != right || list.paddingBottom != bottom) {
            list.setPadding(left, top, right, bottom)
        }
    }

    /** The content starts inside the border. */
    private fun borderPx(): Int = frame.px(frame.edges.borderStart(frame.horizontal))
}
