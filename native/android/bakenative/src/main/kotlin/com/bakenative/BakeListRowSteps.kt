package com.bakenative

/** An item that stays, before and after a change of the data. */
internal data class ListRowMove(val from: Int, val to: Int)

/**
 * The steps that a RecyclerView adapter reports, one after the other, so that every kept item goes
 * to its new position with its view. All other items are only counted: they are inserted or removed
 * in the gaps between the kept ones. A position belongs to at most one kept item on each side.
 */
internal fun listRowSteps(
    before: Int,
    after: Int,
    kept: List<ListRowMove>,
    move: (from: Int, to: Int) -> Unit,
    insert: (at: Int, count: Int) -> Unit,
    remove: (at: Int, count: Int) -> Unit,
) {
    val order = kept.sortedBy { it.to }
    val at = IntArray(order.size) { order[it].from }
    // Put the kept items into their new order.
    for (i in 1 until at.size) {
        val from = at[i]
        val to = at[i - 1]
        if (from > to) continue
        move(from, to)
        for (j in at.indices) if (at[j] in (from + 1)..to) at[j]--
        at[i] = to
    }
    // Then give each gap its new size, from the top. `shift` is what the gaps above have added.
    var shift = 0
    fun resizeGap(oldStart: Int, oldEnd: Int, newStart: Int, newEnd: Int) {
        val old = oldEnd - oldStart
        val new = newEnd - newStart
        if (new > old) insert(oldEnd + shift, new - old)
        if (new < old) remove(oldEnd + shift - (old - new), old - new)
        shift += new - old
    }
    var oldStart = 0
    var newStart = 0
    for (i in order.indices) {
        resizeGap(oldStart, at[i], newStart, order[i].to)
        oldStart = at[i] + 1
        newStart = order[i].to + 1
    }
    resizeGap(oldStart, before, newStart, after)
}
