package com.bakenative

import androidx.recyclerview.widget.RecyclerView

/**
 * Where a RecyclerView stands, as an offset in the content (dp), and how it gets to another one. RecyclerView knows only
 * the places of the rows that are laid out, so the offset comes from the first one in view and from [metrics].
 */
internal class BakeListPosition(
    private val list: RecyclerView,
    private val layout: BakeListLayoutManager,
    private val masonry: BakeMasonryLayoutManager,
    private val metrics: BakeListMetrics,
    private val frame: BakeListFrame,
) {
    /** The offset now. Without a layout it is the one that the list is about to have. */
    fun offsetDp(): Float = laidOutOr(metrics.currentScrollOffsetDp)

    fun laidOutOr(other: Float): Float = laidOutDp().orIfNaN(other)

    /** The offset that the rows on the screen say, NaN when none is laid out. */
    fun laidOutDp(): Float {
        if (metrics.itemCount <= 0) return 0f
        if (metrics.masonry) return masonry.scrollOffsetDp()
        val first = layout.firstInView() ?: return Float.NaN
        val position = list.getChildAdapterPosition(first)
        if (position == RecyclerView.NO_POSITION) return Float.NaN
        val start = if (frame.horizontal) first.left else first.top
        return metrics.scrollOffsetFromFirstVisible(position, frame.dp(start))
    }

    /** The next layout puts the rows at [offsetDp]. */
    fun layOutAt(offsetDp: Float) {
        val target = metrics.positionForScrollOffset(offsetDp) ?: return
        layout.scrollToPositionWithOffset(target.adapterPosition, frame.px(target.offsetFromPaddingDp))
    }

    /** The room before the first row, as the padding of the view. */
    fun pad() {
        val px = frame.px(metrics.topPadDp()).coerceAtLeast(0)
        if (list.clipToPadding != (px == 0)) list.clipToPadding = px == 0
        val left = if (frame.horizontal) px else 0
        val top = if (frame.horizontal) 0 else px
        if (list.paddingLeft != left || list.paddingTop != top || list.paddingRight != 0 || list.paddingBottom != 0) {
            list.setPadding(left, top, 0, 0)
        }
    }
}
