package com.bakenative

/** Tells the core where the slots and the content of a list are, and JavaScript where its scroll is. All values are dp. */
internal class BakeListReports(private val metrics: BakeListMetrics) {
    /** The core places a slot in page coordinates (client rects, accessibility frames) at the row
     *  the recycler bound it to, less the list's scroll: the host reports both. */
    var onSlotRow: ((slotIndex: Int, row: Int) -> Unit)? = null
    var onSlotLayout: ((slotIndex: Int, row: Int, xDp: Float, yDp: Float) -> Unit)? = null
    var onContentSize: ((widthDp: Float, heightDp: Float) -> Unit)? = null
    var onScrollOffset: ((xDp: Float, yDp: Float) -> Unit)? = null
    var onScrollEvent: (
        (
            xDp: Float,
            yDp: Float,
            contentWidthDp: Float,
            contentHeightDp: Float,
            viewportWidthDp: Float,
            viewportHeightDp: Float,
            isAtEnd: Boolean,
        ) -> Unit
    )? = null

    private val scrollEvents = BakeListScrollEvents()

    /** The host drops the view: nobody hears of it any more. */
    fun forget() {
        onSlotRow = null
        onSlotLayout = null
        onContentSize = null
        onScrollOffset = null
        onScrollEvent = null
    }

    /** The slot shows no row. */
    fun unbound(slotIndex: Int) = tell(slotIndex, -1, 0f, 0f)

    fun bound(slotIndex: Int, row: Int, horizontal: Boolean) {
        val along = metrics.rowTopDp(row)
        tell(slotIndex, row, if (horizontal) along else 0f, if (horizontal) 0f else along)
    }

    fun slots(slots: BakeListSlots<*, *>, horizontal: Boolean) {
        for (index in 0 until slots.items.size) {
            val owner = slots.owners[index]
            if (owner != null && owner.isBound && owner.boundRow in 0 until metrics.itemCount) {
                bound(index, owner.boundRow, horizontal)
            } else {
                unbound(index)
            }
        }
    }

    fun content(horizontal: Boolean, viewportW: Float, viewportH: Float) {
        onContentSize?.invoke(contentW(horizontal, viewportW), contentH(horizontal, viewportH))
    }

    fun offset(scroll: Float, horizontal: Boolean) {
        onScrollOffset?.invoke(if (horizontal) scroll else 0f, if (horizontal) 0f else scroll)
    }

    /** The `scroll` event, when something in it is new. */
    fun scrolled(scroll: Float, horizontal: Boolean, viewportW: Float, viewportH: Float) {
        val tell = onScrollEvent ?: return
        val x = if (horizontal) scroll else 0f
        val y = if (horizontal) 0f else scroll
        val width = contentW(horizontal, viewportW)
        val height = contentH(horizontal, viewportH)
        val isAtEnd = metrics.isNearBottom(scroll)
        if (scrollEvents.changed(x, y, width, height, viewportW, viewportH, isAtEnd)) {
            tell(x, y, width, height, viewportW, viewportH, isAtEnd)
        }
    }

    private fun contentW(horizontal: Boolean, viewportW: Float) = if (horizontal) metrics.contentExtentDp() else viewportW

    private fun contentH(horizontal: Boolean, viewportH: Float) = if (horizontal) viewportH else metrics.contentExtentDp()

    private fun tell(slotIndex: Int, row: Int, xDp: Float, yDp: Float) {
        val layout = onSlotLayout
        if (layout != null) layout(slotIndex, row, xDp, yDp) else onSlotRow?.invoke(slotIndex, row)
    }
}
