package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** `data-bake-list-rows`: JS moves the slots with a change of the data, and the list only moves the views. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ListRowsTest {
    private val host = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )
    private val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
    private val slots = (0 until 8).map { i ->
        (host.createView(VIEW_KIND_VIEW) as BakeView).also { host.insertChild(list, it, i) }
    }
    private val binds = mutableListOf<Pair<Int, Int>>()
    private val unbinds = mutableListOf<Int>()

    private fun show(flags: Int, count: Int = 10) {
        host.setListFlags(list, flags)
        host.setListConfig(list, count, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        list.setBindHandlers({ slot, row -> binds.add(slot to row) }, { unbinds.add(it) })
    }

    private fun bound() = slots.indices.associateWith(list::boundRowForSlotForTest).filterValues { it >= 0 }

    private fun commit(rows: IntArray, count: Int? = null, prepend: Int = 0) {
        host.deferListSync = true
        count?.let { host.setListConfig(list, it, 50f, false) }
        host.applyListRows(list, rows)
        if (prepend > 0) host.applyListPrepend(list, seq = 1, delta = prepend)
        host.deferListSync = false
        host.flushPendingListUpdates()
    }

    /** The new rows: `next` for the bound slots, rows below the window for the others. */
    private fun rows(count: Int, next: (Int) -> Int): IntArray {
        val moved = bound().mapValues { next(it.value) }
        val free = (0 until count).reversed().filter { it !in moved.values }.iterator()
        return IntArray(slots.size) { moved[it] ?: free.next() }
    }

    @Test
    fun anInsertInTheWindowMovesTheViewsWithoutABind() {
        for (flags in listOf(0, LIST_FLAG_DYNAMIC_HEIGHT)) {
            show(flags)
            binds.clear()
            unbinds.clear()
            val last = bound().values.max()
            val holders = bound().keys.associateWith { slots[it].parent }
            val rows = rows(11) { if (it == 0) 0 else if (it == last) 1 else it + 1 }
            commit(rows, 11)
            assertEquals(emptyList<Pair<Int, Int>>(), binds)
            assertEquals(emptyList<Int>(), unbinds)
            for ((slot, holder) in holders) {
                assertEquals(rows[slot], list.boundRowForSlotForTest(slot))
                assertSame(holder, slots[slot].parent)
                assertEquals(rows[slot] * 50, (holder as android.view.View).top)
            }
            host.setListConfig(list, 0, 50f, false)
        }
    }

    @Test
    fun rowsAtTheTopKeepTheVisibleViewsInPlace() {
        show(LIST_FLAG_DYNAMIC_HEIGHT)
        val rows = rows(12) { it + 2 }
        val visible = bound().keys
        commit(rows, 12, prepend = 2)
        assertEquals(emptyList<Pair<Int, Int>>(), binds)
        assertEquals(100f, list.currentScrollOffsetDp().second, 0.5f)
        for (slot in visible) assertEquals(rows[slot], list.boundRowForSlotForTest(slot))
    }

    @Test
    fun anInvertedListMovesItsViewsToo() {
        show(LIST_FLAG_INVERTED)
        val top = bound().values.max()
        val rows = rows(11) { if (it == 0) 0 else if (it == top) 1 else it + 1 }
        val visible = bound().keys
        commit(rows, 11)
        assertEquals(emptyList<Pair<Int, Int>>(), binds)
        for (slot in visible) assertEquals(rows[slot], list.boundRowForSlotForTest(slot))
    }

    @Test
    fun aHeightOfTheSameCommitBelongsToTheNewRow() {
        show(LIST_FLAG_DYNAMIC_HEIGHT)
        val last = bound().values.max()
        val rows = rows(11) { if (it == 0) 0 else if (it == last) 1 else it + 1 }
        val slot = rows.indexOf(1)
        host.deferListSync = true
        host.setListConfig(list, 11, 50f, false)
        host.setFrame(slots[slot], 0f, 0f, 300f, 90f)
        host.applyListRows(list, rows)
        host.deferListSync = false
        host.flushPendingListUpdates()
        assertEquals(90f, list.metrics.rowExtentDp(1), 0.01f)
        assertEquals(50f, list.metrics.rowExtentDp(last), 0.01f)
        assertEquals(140, (slots[rows.indexOf(2)].parent as android.view.View).top)
    }

    @Test
    fun rowsThatRepeatBindTheListAnew() {
        show(0)
        commit(IntArray(slots.size) { 0 })
        assertTrue(binds.isNotEmpty())
        val visible = bound().values
        assertEquals(visible.size, visible.toSet().size)
        assertTrue(visible.containsAll(listOf(0, 1, 2, 3)))
    }
}
