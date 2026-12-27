package com.bakenative

import androidx.recyclerview.widget.ListUpdateCallback
import kotlin.math.max

/** `EmptyRows::choose_in_list` of the core. It writes the rows in order to `out` and returns how many, at most one for each run and `limit` more. The answer is `count.inv()` when a run near the screen has none of the `limit` slots. */
internal fun interface BakeEmptyRowChoice {
    fun choose(
        runs: IntArray, tops: FloatArray, runCount: Int, marked: IntArray, markedCount: Int,
        offset: Float, viewport: Float, maxScroll: Float, inverted: Boolean, edge: Float, limit: Int, out: IntArray,
    ): Int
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
    /** Tries the rows that are laid out without a slot again. True when one still has none. */
    private val bindAgain: () -> Boolean,
    private val look: () -> Unit,
) {
    var choice: BakeEmptyRowChoice? = null
    val reach = BakeListReach(metrics)
    val need = BakeListSlotNeed(metrics, slots)

    /** The offset of the last choice, and whether a run has more than the one item it always has. */
    private var chosenAt = Float.NaN
    private var hasMore = false
    private var asked = false

    /** A run near the screen has no slot. */
    private var short = false
    private var posted = false
    private var looks = false

    /** A row that is laid out has no slot. One may be free when other rows opened or went. */
    private var waits = false
    private var binds = 0
    private var bindsAtLook = 0
    private var markedAtLook = 0

    // They stay for the next choice.
    private var runs = IntArray(0)
    private var tops = FloatArray(0)
    private var marked = IntArray(0)
    private var chosen = IntArray(0)
    private var shown = IntArray(0)

    /** A slot shows [row] from now on. When it is as high as the row before it, no frame comes. [isFlat]: it is 0 high still. */
    fun bound(row: Int, isFlat: Boolean) {
        binds++
        val mayBeEmptyNow = isFlat && metrics.rowExtentDp(row) > 0f
        if (mayBeEmptyNow || (metrics.emptyRows > 0 && !metrics.isMeasured(row))) postLook()
    }

    /** A row that is laid out got no slot, or lost it. */
    fun unbound() {
        waits = true
        postLook()
    }

    /** After a measurement. It ends when a look finds nothing new: the other marked rows are far away. */
    fun measured() {
        val moves = (metrics.markedRows > 0 || waits) && (binds != bindsAtLook || metrics.markedRows != markedAtLook)
        if (slots.refused || moves || (!looks && (waits || short) && need.isDue())) postLook()
    }

    /** JavaScript made slots. True when rows that are laid out without one have been given them. */
    fun slotsCame(): Boolean {
        if (!waits && !short) return false
        if (short) metrics.emptyRowsChanged = true
        val waited = waits
        if (waits) tryAgain()
        postLook()
        return waited
    }

    private fun tryAgain() {
        need.startLook()
        waits = bindAgain()
        need.endRun()
    }

    /** JavaScript took over a first screen that was there before it, and heard nothing until now. */
    fun jsListens() {
        asked = false
        need.forget()
        if (metrics.emptyRows > 0) metrics.emptyRowsChanged = true
        postLook()
    }

    private fun postLook() {
        if (posted) return
        posted = true
        post {
            posted = false
            bindsAtLook = binds
            markedAtLook = metrics.markedRows
            slots.beginTurn()
            looks = true
            if (waits) tryAgain()
            look()
            looks = false
            // Another look comes when rows were laid out in this one.
            if (!posted) {
                need.endLook()
                need.ask()
            }
        }
    }

    /** Whether the items are to be chosen for the scroll [offset]: others are empty now, or the slots do not go round there. */
    fun mustChooseAt(offset: Float): Boolean {
        if (metrics.emptyRowsChanged) return true
        return hasMore && offset != chosenAt && isCutAt(offset)
    }

    private fun isCutAt(offset: Float): Boolean {
        reach.find(offset, slots.items.size, toChoose = false)
        return reach.isCut
    }

    /** Before rows are laid out for the scroll [offset]. While the list scrolls, the items can change only after that. */
    fun prepare(offset: Float) {
        if (!isCutAt(offset) || !hasMore || offset == chosenAt) return
        metrics.emptyRowsChanged = true
        postLook()
    }

    /** Chooses again for the scroll [offset] and tells [changes]. False when the items stay as they are. */
    fun sync(offset: Float, changes: ListUpdateCallback, onBind: ((Int, Int) -> Unit)?): Boolean {
        metrics.emptyRowsChanged = false
        chosenAt = offset
        metrics.awaitedRow = -1
        val old = metrics.shownRows
        short = false
        need.noClosedRuns()
        hasMore = false
        val size = if (metrics.emptyRows > 0) findShownRows(slots.items.size, offset) else -1
        val same = if (size < 0) old == null else old != null && isShown(old, size)
        val next = if (same) old else if (size < 0) null else shown.copyOf(size)
        metrics.shownRows = next
        if (onBind != null) askForItems(onBind)
        if (short && need.isDue()) postLook()
        if (same) return false
        val count = metrics.itemCount
        tellShownRows(old ?: IntArray(count) { it }, next ?: IntArray(count) { it }, metrics.inverted, changes)
        return true
    }

    /** Whether [rows] are the [size] rows in [shown]. A loop, because a range makes an object for each row. */
    private fun isShown(rows: IntArray, size: Int): Boolean {
        if (rows.size != size) return false
        for (i in 0 until size) if (rows[i] != shown[i]) return false
        return true
    }

    /** An empty row that is no item cannot say that it grew, so JavaScript names the rows that get another item of the data. */
    private fun askForItems(onBind: (Int, Int) -> Unit) {
        val asks = metrics.emptyRows > 0 && (asked || metrics.adapterCount < metrics.itemCount)
        if (asks == asked) return
        asked = asks
        onBind(LIST_ASKS_FOR_ITEMS, if (asks) LIST_NEWS_ASK else LIST_NEWS_STOP)
    }

    /** Writes the rows that are items to [shown] and returns how many, or -1 when every row is one. */
    private fun findShownRows(slots: Int, offset: Float): Int {
        val choice = choice ?: return -1
        val count = metrics.itemCount
        if (marked.size < metrics.emptyRows) {
            val room = metrics.emptyRows * 3 / 2
            runs = IntArray(2 * room)
            tops = FloatArray(room)
            marked = IntArray(room)
        }
        var runCount = 0
        var markedCount = 0
        var unknown = -1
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
                if (unknown < 0 && top < end && top + extent > offset && !metrics.isMeasured(row)) unknown = row
                continue
            }
            if (!metrics.isMeasured(row)) marked[markedCount++] = row
            if (runCount == 0 || runs[2 * runCount - 1] != row) {
                runs[2 * runCount] = row
                tops[runCount++] = top
            }
            runs[2 * runCount - 1] = row + 1
        }
        reach.find(offset, slots, toChoose = true)
        // A closed run beside the viewport needs only the row that tells when it grows. More would change with each row
        // that the reader scrolls by.
        val rests = markedCount == 0 && reach.runsInView == 0
        val limit = if (rests) 0 else max(0, slots - reach.rows)
        if (chosen.size < runCount + limit) chosen = IntArray((runCount + limit) * 3 / 2)
        val answer = choice.choose(
            runs, tops, runCount, marked, markedCount,
            offset, metrics.viewportExtentDp, metrics.maxScrollDp(), metrics.inverted, metrics.edgeDp, limit, chosen,
        )
        if (answer == -1) return -1
        val chosenCount = if (answer < 0) answer.inv() else answer
        hasMore = chosenCount > runCount
        short = answer < 0 && unknown < 0 && !rests
        if (short) nameClosedRuns(runCount, offset, limit)
        if (answer < 0) metrics.awaitedRow = unknown
        if (shown.size < count - metrics.emptyRows + chosenCount) shown = IntArray(count)
        var at = 0
        var next = 0
        for (row in 0 until count) {
            val empty = metrics.rowExtentDp(row) <= 0f
            if (empty && (next == chosenCount || chosen[next] != row)) continue
            if (empty) next++
            shown[at++] = row
        }
        return at
    }

    /** The first chosen row of each run that is up to a viewport away. [limit] slots are left for these runs. */
    private fun nameClosedRuns(runCount: Int, offset: Float, limit: Int) {
        val viewport = metrics.viewportExtentDp
        val near = (0 until runCount).filter { tops[it] in offset - viewport..offset + 2 * viewport }
        need.closedRuns(IntArray(near.size) { i -> chosen.first { it >= runs[2 * near[i]] } }, max(0, near.size - limit))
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
