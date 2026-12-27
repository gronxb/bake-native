package com.bakenative

import kotlin.math.max
import kotlin.math.min

/**
 * Each row in view has a slot. A list that has too few asks JavaScript for more: it binds the slots that are not there
 * yet to the rows that lack one, the last slot first, which says how many there have to be. It asks when the rows that
 * have a slot have their heights: before that nobody knows how many rows are in view, and rows that turn out 0 high need
 * none. One need is asked for once, however long the render takes.
 */
internal class BakeListSlotNeed(private val metrics: BakeListMetrics, private val slots: BakeListSlots<*, *>) {
    /** Who hears of a bind, or null. */
    var listener: () -> ((slotIndex: Int, row: Int) -> Unit)? = { null }

    /** Rows that are laid out without a slot: each one with a height, and one of each closed run that has none at all. */
    private val bare = ArrayList<Int>()
    private var bareRuns = 0

    /** The closed run that [visit] is in: its first row, or -1. */
    private var run = -1
    private var runHasSlot = false

    /** One row of each closed run near the screen, and how many of these runs have no slot. They can be off the screen. */
    private var closed = NONE
    private var closedLack = 0

    /** The number of slots of the last ask, and its rows, for the slots from [first] on. */
    private var asked = 0
    private var first = 0
    private var rows = NONE

    fun startLook() {
        bare.clear()
        bareRuns = 0
        run = -1
    }

    /** The next row that is laid out, in their order. */
    fun visit(row: Int, hasSlot: Boolean) {
        if (metrics.isEmpty(row)) {
            runHasSlot = hasSlot || (run >= 0 && runHasSlot)
            if (run < 0) run = row
            return
        }
        endRun()
        if (!hasSlot) bare.add(row)
    }

    /** After the last [visit]. */
    fun endRun() {
        if (run >= 0 && !runHasSlot) {
            bare.add(run)
            bareRuns++
        }
        run = -1
    }

    fun closedRuns(rows: IntArray, lack: Int) {
        closed = rows
        closedLack = lack
    }

    fun noClosedRuns() = closedRuns(NONE, 0)

    private fun runsOffScreen() = max(0, closedLack - bareRuns)

    private fun total() = min(slots.items.size + bare.size + runsOffScreen(), MOST_SLOTS)

    /** Whether [ask] has something to say. */
    fun isDue(): Boolean =
        total() > max(slots.items.size, asked) && !slots.waitsForJs && listener() != null && slots.boundRowsAreMeasured(metrics)

    fun ask() {
        if (!isDue()) return
        val tell = listener() ?: return
        val from = slots.items.size
        val runs = closed.filter { it < metrics.itemCount && it !in bare && !slots.shows(it) }.take(runsOffScreen())
        val named = (bare + runs).take(MOST_SLOTS - from).toIntArray()
        asked = total()
        first = from
        rows = named
        // JavaScript may render at the first bind. The slots that are there then get their rows from the list.
        for (i in named.indices.reversed()) if (from + i >= slots.items.size) tell(from + i, named[i])
    }

    /** The free slot that [row] was named for, or -1. JavaScript has drawn the row in it. */
    fun slotFor(row: Int): Int {
        for (i in rows.indices) if (rows[i] == row && first + i < slots.items.size && first + i !in slots.owners) return first + i
        return -1
    }

    /** The rows are laid out with the slots that came. */
    fun endLook() {
        if (rows.isNotEmpty() && slots.items.size >= first + rows.size) rows = NONE
    }

    /** JavaScript heard nothing until now. */
    fun forget() {
        asked = 0
        rows = NONE
    }

    private companion object {
        val NONE = IntArray(0)

        /** The next number has its own meaning. */
        const val MOST_SLOTS = LIST_ASKS_FOR_ITEMS - 1
    }
}
