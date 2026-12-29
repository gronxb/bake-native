package com.bakenative

import java.lang.ref.WeakReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** The walk over the lists of a page after a commit. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ActiveListsTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val host = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    /** A list whose next walk finds a row of 120 dp that it still counts as 50: the row came in without a new frame. */
    private fun listWithANewSize(node: Long): Pair<BakeRecyclerList, Int> {
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slots = List(4) { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        host.setHandlers(list, node, HANDLER_SCROLL)
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 20, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        val slot = slots.indices.first { list.boundRowForSlotForTest(it) == 0 }
        host.setFrame(slots[slot], 0f, 0f, 300f, 120f)
        list.scrollToDp(0f, 700f, animated = false)
        val row = list.boundRowForSlotForTest(slot)
        assertTrue("SETUP: the view shows another row, $row", row > 0)
        assertEquals("SETUP: its size is not known yet", 50f, list.metrics.rowExtentDp(row), 0f)
        return list to row
    }

    /** A new size tells the page, and the page can take the list away and bring another one in the same moment. */
    @Test
    fun aListThatLeavesInItsOwnUpdateDoesNotStopTheOthers() {
        val lists = List(3) { listWithANewSize(100L + it) }
        val left = ArrayList<Long>()
        host.onSetListContentSize = { node, _, _ ->
            if (left.isEmpty()) {
                left.add(node)
                host.releaseViewResources(lists[(node - 100L).toInt()].first)
                host.createView(VIEW_KIND_LIST)
            }
        }
        host.flushPendingListUpdates()
        assertEquals("one list left", 1, left.size)
        assertEquals("the size of the row in each list", listOf(120f, 120f, 120f), lists.map { (list, row) -> list.metrics.rowExtentDp(row) })
    }

    @Test
    fun aListThatLeavesTakesNoTurnFromTheNextOne() {
        val lists = BakeActiveLists()
        val (first, second, third, late) = List(4) { BakeRecyclerList(RuntimeEnvironment.getApplication()) }
        for (list in listOf(first, second, third)) lists.add(list)
        val turns = ArrayList<BakeRecyclerList>()
        lists.measureEach {
            turns.add(it)
            if (it === first) {
                lists.remove(first)
                lists.add(late)
            }
            false
        }
        assertEquals(listOf(first, second, third), turns)
        turns.clear()
        lists.measureEach { turns.add(it) }
        assertEquals("the next walk", listOf(second, third, late), turns)
    }

    /** The page can commit in its turn, and a commit walks the lists. */
    @Test
    fun aWalkInsideAWalkTakesNoTurnFromTheOuterOne() {
        val lists = BakeActiveLists()
        val (first, second, third, late) = List(4) { BakeRecyclerList(RuntimeEnvironment.getApplication()) }
        for (list in listOf(first, second, third)) lists.add(list)
        val outer = ArrayList<BakeRecyclerList>()
        val inner = ArrayList<List<BakeRecyclerList>>()
        val any = lists.measureEach {
            outer.add(it)
            if (it === second) {
                lists.remove(third)
                lists.add(late)
            }
            val turns = ArrayList<BakeRecyclerList>()
            assertTrue("the answer of the inner walk", lists.measureEach { list -> turns.add(list) })
            inner.add(turns)
            false
        }
        assertEquals("the outer walk", listOf(first, second, third), outer)
        assertEquals("the inner walks", listOf(listOf(first, second, third), listOf(first, second, late), listOf(first, second, late)), inner)
        assertFalse("the answer of the outer walk", any)
    }

    @Test
    fun anInnerWalkThatFailsLeavesTheOuterOneAsItWas() {
        val lists = BakeActiveLists()
        val all = List(3) { BakeRecyclerList(RuntimeEnvironment.getApplication()) }
        all.forEach(lists::add)
        val outer = ArrayList<BakeRecyclerList>()
        lists.measureEach {
            outer.add(it)
            assertThrows(IllegalStateException::class.java) { lists.measureEach { error("the page fails") } }
            false
        }
        assertEquals(all, outer)
    }

    @Test
    fun aWalkDoesNotKeepAList() {
        val lists = BakeActiveLists()
        fun walked(): WeakReference<BakeRecyclerList> {
            val list = BakeRecyclerList(RuntimeEnvironment.getApplication())
            lists.add(list)
            lists.add(list)
            var turns = 0
            lists.measureEach { turns++; false }
            assertEquals("SETUP: the list has one turn", 1, turns)
            return WeakReference(list)
        }
        val list = walked()
        repeat(20) { if (list.get() != null) System.gc() }
        assertNull("the list is gone when nobody else has it", list.get())
        lists.add(BakeRecyclerList(RuntimeEnvironment.getApplication()))
        assertEquals("the next one takes its place", 1, lists.size)
    }

    @get:Rule val coreMasonry = CoreMasonryRule()

    @Test
    fun releasingAListClosesItsMasonryStorage() {
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        list.metrics.setFlags(masonryListFlags(columns = 2))
        list.metrics.setConfig(6, 100f)
        val layout = requireNotNull(list.metrics.masonryLayout)
        assertTrue(layout.totalExtentDp > 0f)
        host.releaseViewResources(list)
        assertEquals(0f, layout.totalExtentDp, 0f)
        assertNull(list.metrics.masonryLayout)
    }
}
