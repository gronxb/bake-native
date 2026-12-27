package com.bakenative

/**
 * Each row in view has a slot. A list that has too few binds the slots that are not there yet: that asks JavaScript for
 * them. [BakeListSlotNeedRule] says which ones. The list asks it when the rows that have a slot have their heights, and
 * only when a row lacks a slot and something changed since the last answer.
 */
internal class BakeListSlotNeed(private val metrics: BakeListMetrics, private val slots: BakeListSlots<*, *>) {
    /** Who hears of a bind, or null. */
    var listener: () -> ((slotIndex: Int, row: Int) -> Unit)? = { null }

    /** The rows that are laid out, each with its facts, and how many have no slot. */
    private var laidOut = NONE
    private var count = 0
    private var bare = 0

    /** One row of each closed run near the screen, and how many of these runs have no slot. They can be off the screen. */
    private var closed = NONE
    private var closedLack = 0

    /** Something is new since the last answer. */
    private var isNew = false

    /** The number of slots of the last ask, and its slots and their rows, the last slot first. */
    private var asked = 0
    private var asks = NONE

    fun startLook() {
        count = 0
        bare = 0
        isNew = true
    }

    /** The next row that is laid out, in their order. */
    fun visit(row: Int, hasSlot: Boolean) {
        if (laidOut.size < 2 * (count + 1)) laidOut = laidOut.copyOf(4 * (count + 8))
        val closed = if (metrics.isEmpty(row)) BakeListSlotNeedRule.CLOSED else 0
        laidOut[2 * count] = row
        laidOut[2 * count + 1] = if (hasSlot) closed or BakeListSlotNeedRule.HAS_SLOT else closed
        count++
        if (!hasSlot) bare++
    }

    fun closedRuns(rows: IntArray, lack: Int) {
        if (lack == closedLack && rows.contentEquals(closed)) return
        closed = rows
        closedLack = lack
        isNew = true
    }

    fun noClosedRuns() = closedRuns(NONE, 0)

    /** Whether [ask] has a question. A list with a slot for each row, or one that waits for slots, has none. */
    fun isDue(): Boolean = isNew && slots.items.size + bare + closedLack > maxOf(slots.items.size, asked) &&
        !slots.waitsForJs && listener() != null && slots.boundRowsAreMeasured(metrics)

    fun ask() {
        if (!isDue()) return
        val tell = listener() ?: return
        isNew = false
        val without = closed.filter { it < metrics.itemCount && !slots.shows(it) }.toIntArray()
        val answer = BakeListSlotNeedRule.core.ask(laidOut, count, without, closedLack, slots.items.size, asked)
        if (answer.isEmpty()) return
        asks = answer
        asked = answer[0] + 1
        // JavaScript may render at the first bind. The slots that are there then get their rows from the list.
        for (i in answer.indices step 2) if (answer[i] >= slots.items.size) tell(answer[i], answer[i + 1])
    }

    /** The free slot that [row] was named for, or -1. JavaScript has drawn the row in it. */
    fun slotFor(row: Int): Int {
        for (i in asks.indices step 2) {
            if (asks[i + 1] == row && asks[i] < slots.items.size && asks[i] !in slots.owners) return asks[i]
        }
        return -1
    }

    /** The rows are laid out with the slots that came. */
    fun endLook() {
        if (asks.isNotEmpty() && slots.items.size > asks[0]) asks = NONE
    }

    /** JavaScript heard nothing until now. */
    fun forget() {
        asked = 0
        asks = NONE
        isNew = true
    }

    private companion object {
        val NONE = IntArray(0)
    }
}
