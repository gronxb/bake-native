package com.bakenative

/** The box of a list on its page, dp. */
internal interface BakeListBox {
    val horizontal: Boolean
    val widthDp: Float
    val heightDp: Float
}

/**
 * What a list tells the core and JavaScript: where its rows are, how large its content is and how
 * far it is scrolled. All along the axis that the list scrolls in, without a view.
 */
internal class BakeListReports(private val metrics: BakeListMetrics, private val box: BakeListBox) {
    /** The core places a slot in page coordinates (client rects, accessibility frames) at the row
     *  this recycler bound it to, less the list's scroll (dp): the host reports both. */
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

    val horizontal get() = box.horizontal

    private val contentWidthDp get() = if (box.horizontal) metrics.contentExtentDp() else box.widthDp
    private val contentHeightDp get() = if (box.horizontal) box.heightDp else metrics.contentExtentDp()

    fun bound(slotIndex: Int, row: Int) {
        val masonry = metrics.masonryLayout
        if (masonry != null) {
            slot(slotIndex, row, masonry.itemLeftDp(row, box.widthDp), masonry.itemTopDp(row))
            return
        }
        val along = metrics.rowTopDp(row)
        slot(slotIndex, row, if (box.horizontal) along else 0f, if (box.horizontal) 0f else along)
    }

    fun unbound(slotIndex: Int) = slot(slotIndex, -1, 0f, 0f)

    fun contentSize() {
        onContentSize?.invoke(contentWidthDp, contentHeightDp)
    }

    fun scrollOffset(scrollDp: Float) {
        onScrollOffset?.invoke(if (box.horizontal) scrollDp else 0f, if (box.horizontal) 0f else scrollDp)
    }

    /** The scroll event of JavaScript, unless it would say what the last one said. */
    fun scrollEvent(scrollDp: Float) {
        val send = onScrollEvent ?: return
        val x = if (box.horizontal) scrollDp else 0f
        val y = if (box.horizontal) 0f else scrollDp
        val contentW = contentWidthDp
        val contentH = contentHeightDp
        val atEnd = metrics.isNearBottom(scrollDp)
        if (scrollEvents.changed(x, y, contentW, contentH, box.widthDp, box.heightDp, atEnd)) {
            send(x, y, contentW, contentH, box.widthDp, box.heightDp, atEnd)
        }
    }

    private fun slot(slotIndex: Int, row: Int, xDp: Float, yDp: Float) {
        val layout = onSlotLayout
        if (layout != null) layout(slotIndex, row, xDp, yDp) else onSlotRow?.invoke(slotIndex, row)
    }
}
