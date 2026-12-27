package com.bakenative

import android.content.Context
import android.view.View
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.ceil
import kotlin.math.max

/**
 * How far beyond the viewport a list with rows that are 0 high lays out. Such a row says that it grew only when it is
 * laid out. On one side the offset goes along with that, so a scroll would go over rows that were never on the screen:
 * there the rows up to a viewport away are laid out, as far as the slots go. On the other side only the edge is.
 */
internal class BakeListReach(private val metrics: BakeListMetrics) {
    /** In dp from each edge of the viewport. */
    var above = 0f
        private set
    var below = 0f
        private set

    /** The rows with a height that are laid out. They have their slots first. */
    var rows = 0
        private set

    /** Closed runs inside the viewport. */
    var runsInView = 0
        private set

    /** There are more items than slots, or no room for a run that is to be laid out. */
    var isCut = false
        private set

    private var offset = 0f
    private var known = false
    private var room = 0

    /** For the scroll [offset]. A run counts with the items it has, or before they are chosen, [toChoose], with one. */
    fun find(offset: Float, slots: Int, toChoose: Boolean) {
        above = 0f
        below = 0f
        rows = 0
        runsInView = 0
        isCut = false
        this.offset = offset
        known = metrics.emptyRows > 0 && metrics.viewportExtentDp > 0f
        if (!known) return
        val down = if (metrics.inverted) -1 else 1
        val end = offset + metrics.viewportExtentDp
        val first = metrics.rowAtDp(offset)
        val firstTop = metrics.rowTopDp(first)
        var row = first
        var top = firstTop
        room = slots
        while (row in 0 until metrics.itemCount && top < end - EDGE_DP) {
            val extent = metrics.rowExtentDp(row)
            if (extent > 0f) {
                rows++
                room--
                top += extent
                row += down
            } else {
                val past = pastRun(row, down)
                runsInView++
                room -= itemsOf(row, past, toChoose)
                row = past
            }
        }
        val all = metrics.viewportExtentDp
        if (metrics.holdsLowerEdge) {
            above = side(first - down, -down, offset - firstTop, 0f, toChoose)
            below = side(row, down, top - end, all, toChoose)
        } else {
            below = side(row, down, top - end, 0f, toChoose)
            above = side(first - down, -down, offset - firstTop, all, toChoose)
        }
        if (room < 0) isCut = true
    }

    /** Whether [row] is laid out at the offset of the last [find]. */
    fun has(row: Int): Boolean {
        if (!known || row !in 0 until metrics.itemCount) return false
        val top = metrics.rowTopDp(row)
        return top <= offset + metrics.viewportExtentDp + below + EDGE_DP &&
            top + metrics.rowExtentDp(row) >= offset - above - EDGE_DP
    }

    /** The same for each list. Without rows that are 0 high only the rows in view are laid out. */
    fun laysOut(row: Int): Boolean {
        if (known) return has(row)
        if (row !in 0 until metrics.itemCount) return false
        val top = metrics.rowTopDp(row)
        return top < offset + metrics.viewportExtentDp && top + metrics.rowExtentDp(row) > offset
    }

    /** From [from] away from the viewport, whose edge is [distance] away. Returns how far the last run is that fits. */
    private fun side(from: Int, step: Int, distance: Float, most: Float, toChoose: Boolean): Float {
        var row = from
        var at = max(0f, distance)
        var reach = 0f
        var between = 0
        // RecyclerView lays out the row behind the last run too.
        var behind = 0
        while (row in 0 until metrics.itemCount && at <= most + EDGE_DP) {
            val extent = metrics.rowExtentDp(row)
            if (extent > 0f) {
                if (at <= EDGE_DP) take(1) else between++
                at += extent
                row += step
                continue
            }
            val past = pastRun(row, step)
            val items = itemsOf(row, past, toChoose)
            val next = if (past in 0 until metrics.itemCount) 1 else 0
            if (between + items + next > room) {
                isCut = true
                break
            }
            take(between)
            room -= items
            between = 0
            if (at > EDGE_DP) {
                reach = at
                behind = next
            }
            row = past
        }
        take(behind)
        return reach
    }

    private fun take(count: Int) {
        rows += count
        room -= count
    }

    private fun pastRun(from: Int, step: Int): Int {
        var row = from
        while (row in 0 until metrics.itemCount && metrics.rowExtentDp(row) <= 0f) row += step
        return row
    }

    private fun itemsOf(from: Int, past: Int, toChoose: Boolean): Int = when {
        toChoose -> 1
        from < past -> metrics.itemsBetween(from, past)
        else -> metrics.itemsBetween(past + 1, from + 1)
    }

    private companion object {
        const val EDGE_DP = 0.5f
    }
}

/** Lays out as far as the [BakeListReach] of [emptyRows] says for the offset that the list is about to have. */
internal class BakeListLayoutManager(
    context: Context,
    private val metrics: BakeListMetrics,
    private val emptyRows: BakeListEmptyRows,
) : LinearLayoutManager(context) {
    private val density = context.resources.displayMetrics.density

    /**
     * The first child that ends below the upper edge, or the last one. Each row is a whole number of pixels high, so
     * a place that is counted from a row far above the edge is off by a part of a pixel for each row between.
     */
    fun firstInView(): View? {
        for (i in 0 until childCount) {
            val child = getChildAt(i) ?: continue
            if ((if (orientation == RecyclerView.VERTICAL) child.bottom else child.right) > 0) return child
        }
        return getChildAt(childCount - 1)
    }

    override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
        emptyRows.prepare(metrics.currentScrollOffsetDp)
        super.onLayoutChildren(recycler, state)
    }

    override fun scrollVerticallyBy(dy: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int {
        prepareAfter(dy)
        return super.scrollVerticallyBy(dy, recycler, state)
    }

    override fun scrollHorizontallyBy(dx: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int {
        prepareAfter(dx)
        return super.scrollHorizontallyBy(dx, recycler, state)
    }

    private fun prepareAfter(px: Int) =
        emptyRows.prepare((metrics.currentScrollOffsetDp + px / density).coerceIn(0f, metrics.maxScrollDp()))

    /** One pixel more, or an empty row at an edge would have no room. */
    override fun calculateExtraLayoutSpace(state: RecyclerView.State, extra: IntArray) {
        super.calculateExtraLayoutSpace(state, extra)
        if (metrics.emptyRows == 0) return
        extra[0] = max(extra[0], ceil(emptyRows.reach.above * density).toInt() + 1)
        extra[1] = max(extra[1], ceil(emptyRows.reach.below * density).toInt() + 1)
    }
}
