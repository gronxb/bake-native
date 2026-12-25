package com.bakenative

/**
 * Rows of a `<List>` that came or went, as the core reports them. [edits] has `at, removed, added` for
 * each run, in the old rows. The core also chose the row that keeps its place on the screen: it was
 * [oldRow] and is [newRow] now.
 */
internal class BakeListRows(val seq: Int, val edits: IntArray, val oldRow: Int, val newRow: Int) {
    /** The list is at its start and stays there. */
    val atStart: Boolean get() = oldRow == AT_START
    val keepsRow: Boolean get() = oldRow >= 0

    /** The new index of an old row, or -1 when it went. */
    fun rowAfter(row: Int): Int {
        var now = row
        for (e in edits.indices step 3) {
            if (row < edits[e]) break
            if (row < edits[e] + edits[e + 1]) return -1
            now += edits[e + 2] - edits[e + 1]
        }
        return now
    }

    /** Whether rows came or went between two old rows, or the [upper] one went. A row that is replaced or leaves its order went. */
    fun changeBetween(upper: Int, kept: Int): Boolean {
        for (e in edits.indices step 3) if (edits[e] <= kept && edits[e] + edits[e + 1] > upper) return true
        return false
    }

    /** How many rows [before] become without a change behind the last edit. */
    fun countAfter(before: Int): Int {
        var count = before
        for (e in edits.indices step 3) count += edits[e + 2] - edits[e + 1]
        return maxOf(0, count)
    }

    /** The [values] of the old rows at their new places, exactly [count] of them, and 0 for a new row. */
    fun move(values: FloatArray, count: Int): FloatArray {
        val moved = FloatArray(count)
        var from = 0
        var to = 0
        fun copy(end: Int) {
            val length = minOf(end - from, count - to)
            if (length > 0) values.copyInto(moved, to, from, from + length)
            to += maxOf(0, end - from)
        }
        for (e in edits.indices step 3) {
            val at = edits[e].coerceIn(from, values.size)
            copy(at)
            to += edits[e + 2]
            from = minOf(values.size, at + edits[e + 1])
        }
        copy(values.size)
        return moved
    }

    companion object {
        const val AT_START = -2
    }
}
