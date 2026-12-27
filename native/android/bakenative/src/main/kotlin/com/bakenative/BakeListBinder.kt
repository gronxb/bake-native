package com.bakenative

import java.util.BitSet

/**
 * Which slot shows which row, and who hears of it. A view asks for a slot when it gets a row, and the core and
 * JavaScript are told. It knows no view: [attach] puts a slot into one, and [isOffscreen] says that one is not laid out.
 */
internal class BakeListBinder<S : Any, H : BakeSlotOwner>(
    private val pool: BakeListSlots<S, H>,
    private val metrics: BakeListMetrics,
    private val reports: BakeListReports,
    private val emptyRows: BakeListEmptyRows,
    private val attach: (S, H) -> Unit,
    private val isOffscreen: (H) -> Boolean,
) {
    /** The slots that lost their rows while the parts of a commit came in. */
    private val waiting = BitSet()

    /** JavaScript draws a row in a slot, and hears that a slot shows none. */
    var onBind: ((slotIndex: Int, row: Int) -> Unit)? = null
    var onUnbind: ((slotIndex: Int) -> Unit)? = null

    init {
        emptyRows.need.listener = { onBind }
    }

    /** False when the row finds no slot. */
    fun bind(view: H, row: Int): Boolean {
        val slot = slotOf(view, row)
        if (slot < 0) return false
        view.boundRow = row
        view.isBound = true
        pool.bound(view)
        reports.bound(slot, row)
        onBind?.invoke(slot, row)
        emptyRows.bound(row, pool.isFlat(slot, reports.horizontal))
        return true
    }

    private fun slotOf(view: H, row: Int): Int {
        if (view.slotIndex in 0 until pool.items.size) return view.slotIndex
        val named = emptyRows.need.slotFor(row)
        val slot = if (named >= 0) named else pool.slotFor(row, view, metrics::isEmpty, isOffscreen)
        if (slot >= 0) give(slot, view)
        return slot
    }

    /** The slot [index] goes to [view], away from the view that has it. */
    fun give(index: Int, view: H) {
        val before = pool.owners[index]
        if (before != null && before !== view) {
            // A row at an edge may be laid out all the same: its place is counted in dp, and the layout has pixels.
            if (before.isBound) emptyRows.unbound()
            if (before.unbind(release = true)) unbound(index)
        }
        attach(pool.items[index], view)
        view.slotIndex = index
        pool.owners[index] = view
    }

    /** RecyclerView took [view] off the screen for good. */
    fun recycled(view: H) {
        val slot = view.slotIndex
        if (view.unbind() && slot >= 0) unbound(slot)
    }

    /** The rows from [fromRow] on lose their slots, or all of them. */
    fun unbindAll(fromRow: Int = -1) {
        for ((index, view) in pool.owners) {
            if (view.boundRow >= fromRow && view.unbind() && index in pool.items.indices) unbound(index)
        }
    }

    private fun unbound(index: Int) {
        if (metrics.inCommit) return waiting.set(index)
        reports.unbound(index)
        onUnbind?.invoke(index)
    }

    /** The commit is closed: the core and JavaScript hear once of each slot that lost its row in it. */
    fun tellUnbound() {
        var index = waiting.nextSetBit(0)
        while (index >= 0) {
            waiting.clear(index)
            unbound(index)
            index = waiting.nextSetBit(index + 1)
        }
    }

    /** Tells the core again where each slot is. */
    fun report() {
        for (index in 0 until pool.items.size) {
            val view = pool.owners[index]
            if (view != null && view.isBound && view.boundRow in 0 until metrics.itemCount) reports.bound(index, view.boundRow)
            else reports.unbound(index)
        }
    }

    /** JavaScript took over a first screen, and heard of no bind before. */
    fun jsListens() {
        pool.tellRows { slot, row -> onBind?.invoke(slot, row) }
        emptyRows.jsListens()
    }
}
