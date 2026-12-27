package com.bakenative

import kotlin.math.max

/** The box of a list on its page, dp. */
internal interface BakeListBox {
    val horizontal: Boolean
    val widthDp: Float
    val heightDp: Float
    val edges: BakeListEdges
}

/**
 * What a list tells the core and JavaScript: where its rows are, how large its content is and how
 * far it is scrolled. All along the axis that the list scrolls in, without a view. The core counts from the outer corner
 * of the box, with the border. JavaScript hears the numbers of the DOM: `scrollHeight` and `clientHeight` have none.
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

    private val bordersAcross get() = box.edges.borders(horizontal = true)
    private val bordersDown get() = box.edges.borders(horizontal = false)
    private val viewportWidthDp get() = max(0f, box.widthDp - bordersAcross)
    private val viewportHeightDp get() = max(0f, box.heightDp - bordersDown)
    private val contentWidthDp get() = if (box.horizontal) metrics.contentExtentDp() else viewportWidthDp
    private val contentHeightDp get() = if (box.horizontal) viewportHeightDp else metrics.contentExtentDp()

    fun bound(slotIndex: Int, row: Int) {
        val along = box.edges.borderStart(box.horizontal) + metrics.rowTopDp(row)
        val beside = box.edges.beforeRows(!box.horizontal)
        slot(slotIndex, row, if (box.horizontal) along else beside, if (box.horizontal) beside else along)
    }

    fun unbound(slotIndex: Int) = slot(slotIndex, -1, 0f, 0f)

    fun contentSize() {
        if (metrics.inCommit) return
        onContentSize?.invoke(contentWidthDp + bordersAcross, contentHeightDp + bordersDown)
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
        val viewportW = viewportWidthDp
        val viewportH = viewportHeightDp
        val atEnd = metrics.isNearBottom(scrollDp)
        if (scrollEvents.changed(x, y, contentW, contentH, viewportW, viewportH, atEnd)) {
            send(x, y, contentW, contentH, viewportW, viewportH, atEnd)
        }
    }

    private fun slot(slotIndex: Int, row: Int, xDp: Float, yDp: Float) {
        val layout = onSlotLayout
        if (layout != null) layout(slotIndex, row, xDp, yDp) else onSlotRow?.invoke(slotIndex, row)
    }
}
