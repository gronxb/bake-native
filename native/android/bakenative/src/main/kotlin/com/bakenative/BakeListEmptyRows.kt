package com.bakenative

import android.content.Context
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.ListUpdateCallback
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.max

/** `empty_rows_in_list` of the core: the rows in order. */
internal fun interface BakeEmptyRowChoice {
    fun choose(
        runs: IntArray, tops: FloatArray, marked: IntArray,
        offset: Float, viewport: Float, maxScroll: Float, inverted: Boolean, limit: Int,
    ): IntArray?
}

/**
 * Which rows are items of the RecyclerView. It binds each item that is 0 high near the viewport, so a closed section
 * of 3000 rows would take 3000 slots. The core chooses a few of them, and the others are no items. Marked rows take
 * turns: [look] runs in a new turn of the main thread, as no commit has to come.
 */
internal class BakeListEmptyRows(
    private val metrics: BakeListMetrics,
    private val slots: BakeListSlots<*, *>,
    private val post: (() -> Unit) -> Unit,
    private val look: () -> Unit,
) {
    var choice: BakeEmptyRowChoice? = null
    private var asked = false
    private var posted = false
    private var binds = 0
    private var bindsAtLook = 0
    private var markedAtLook = 0

    /** A slot shows [row] from now on. When it is as high as the row before it, no frame comes. */
    fun bound(row: Int) {
        binds++
        if (metrics.emptyRows > 0 && !metrics.isMeasured(row)) postLook()
    }

    /** After a measurement. It ends when a look finds nothing new: the other marked rows are far away. */
    fun measured() {
        if (metrics.emptyRows == 0) return
        val moves = metrics.markedRows > 0 && (binds != bindsAtLook || metrics.markedRows != markedAtLook)
        if (slots.refused || moves) postLook()
    }

    private fun postLook() {
        if (posted) return
        posted = true
        post {
            posted = false
            bindsAtLook = binds
            markedAtLook = metrics.markedRows
            slots.beginTurn()
            look()
        }
    }

    /** Chooses again for the scroll [offset] and tells [changes]. False when the items stay as they are. */
    fun sync(offset: Float, changes: ListUpdateCallback, onBind: ((Int, Int) -> Unit)?): Boolean {
        metrics.emptyRowsChanged = false
        val old = metrics.shownRows
        val next = if (metrics.emptyRows > 0) shownRows(slots.items.size, offset) else null
        if (old === next || (old != null && next != null && old.contentEquals(next))) return false
        metrics.shownRows = next
        val count = metrics.itemCount
        tellShownRows(old ?: IntArray(count) { it }, next ?: IntArray(count) { it }, metrics.inverted, changes)
        // An empty row is no item, so JavaScript has to say when it gets another item of the data.
        if (!asked && onBind != null && metrics.adapterCount < count) {
            asked = true
            onBind(LIST_ASKS_FOR_ITEMS, 0)
        }
        return true
    }

    private fun shownRows(slots: Int, offset: Float): IntArray? {
        val choice = choice ?: return null
        val count = metrics.itemCount
        val runs = IntArray(2 * metrics.emptyRows)
        val tops = FloatArray(metrics.emptyRows)
        val marked = IntArray(metrics.emptyRows)
        var runCount = 0
        var markedCount = 0
        var inView = 0
        val end = offset + metrics.viewportExtentDp
        // How far the row is from row 0, which an inverted list has at its end.
        var before = 0f
        val content = metrics.contentExtentDp()
        val pad = metrics.topPadDp()
        for (row in 0 until count) {
            val extent = metrics.rowExtentDp(row)
            val top = if (metrics.inverted) content - before - extent else pad + before
            before += extent
            if (extent > 0f) {
                if (top < end && top + extent > offset) inView++
                continue
            }
            if (!metrics.isMeasured(row)) marked[markedCount++] = row
            if (runCount == 0 || runs[2 * runCount - 1] != row) {
                runs[2 * runCount] = row
                tops[runCount++] = top
            }
            runs[2 * runCount - 1] = row + 1
        }
        val chosen = choice.choose(
            runs.copyOf(2 * runCount), tops.copyOf(runCount), marked.copyOf(markedCount),
            offset, metrics.viewportExtentDp, metrics.maxScrollDp(), metrics.inverted, max(0, slots - inView),
        ) ?: return null
        val shown = IntArray(count - metrics.emptyRows + chosen.size)
        var at = 0
        var next = 0
        for (row in 0 until count) {
            val empty = metrics.rowExtentDp(row) <= 0f
            if (empty && (next == chosen.size || chosen[next] != row)) continue
            if (empty) next++
            shown[at++] = row
        }
        return shown
    }
}

/**
 * The changes that turn the items [old] into [next], both rows in order, from the last item to the first one: so the
 * positions of the items before it still hold. An [inverted] list has its rows from the last one to the first one.
 */
internal fun tellShownRows(old: IntArray, next: IntArray, inverted: Boolean, changes: ListUpdateCallback) {
    fun rowAt(rows: IntArray, position: Int) = if (inverted) -rows[rows.size - 1 - position] else rows[position]
    var i = old.lastIndex
    var j = next.lastIndex
    while (i >= 0 || j >= 0) {
        val from = i
        while (i >= 0 && (j < 0 || rowAt(old, i) > rowAt(next, j))) i--
        if (i < from) changes.onRemoved(i + 1, from - i)
        val last = j
        while (j >= 0 && (i < 0 || rowAt(next, j) > rowAt(old, i))) j--
        if (j < last) changes.onInserted(i + 1, last - j)
        while (i >= 0 && j >= 0 && rowAt(old, i) == rowAt(next, j)) {
            i--
            j--
        }
    }
}

internal class BakeListLayoutManager(context: Context, private val metrics: BakeListMetrics) : LinearLayoutManager(context) {
    /** An empty row at an edge of the viewport is laid out only when there is room behind it. */
    override fun calculateExtraLayoutSpace(state: RecyclerView.State, extra: IntArray) {
        super.calculateExtraLayoutSpace(state, extra)
        if (metrics.emptyRows > 0) for (side in 0..1) extra[side] = max(1, extra[side])
    }
}
