package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class BakeListSlotsTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private class Owner(
        override var slotIndex: Int,
        override var boundRow: Int = slotIndex,
        override var isBound: Boolean = true,
        override var boundAt: Int = 0,
    ) : BakeSlotOwner

    private val slots = BakeListSlots<String, Owner>().apply {
        for (i in 0..2) {
            insert(i, "slot$i")
            owners[i] = Owner(i)
        }
    }
    private val metrics = BakeListMetrics().apply {
        setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        setViewportExtent(50f)
        setConfig(12, 20f)
    }
    private val resized = mutableListOf<Pair<Int, Float>>()
    private val layouts = mutableListOf<Pair<Float, Float>>()

    private fun measure(initial: Boolean, horizontal: Boolean = false, fallback: Float = 0f) =
        slots.measure(metrics, horizontal, initial, currentOffset = { 70f },
            fallback = { fallback },
            resize = { owner, dp -> resized.add(owner.boundRow to dp) },
            layout = { delta, offset -> layouts.add(delta to offset) },
        )

    @Test
    fun sparseOwnersShiftInBothDirectionsAndUnbindBeforeRemoval() {
        slots.owners.remove(1)
        val first = slots.owners.getValue(0)
        val last = slots.owners.getValue(2)
        assertTrue(slots.insert(0, "new"))
        assertEquals(setOf(1, 3), slots.owners.keys)
        assertSame(first, slots.owners[1])
        assertSame(last, slots.owners[3])
        assertEquals(3, last.slotIndex)
        val removed = mutableListOf<Int>()
        slots.remove(1) {
            removed.add(it)
            assertEquals("slot0", slots.items[it])
            assertEquals(-1, first.slotIndex)
            assertEquals(-1, first.boundRow)
            assertFalse(first.isBound)
            assertEquals(3, last.slotIndex)
        }
        assertEquals(listOf(1), removed)
        assertEquals(2, last.slotIndex)
        slots.remove(1) { error("unowned slot") }
        assertEquals(1, last.slotIndex)
        assertEquals(setOf(1), slots.owners.keys)
        assertFalse(slots.insert(-1, "append"))
        assertEquals("append", slots.items.last())
    }

    @Test
    fun recyclingRetainsOwnershipAndNeverUnbindsTwice() {
        val owner = slots.owners.getValue(2)
        owner.isBound = false
        assertTrue(owner.unbind())
        assertEquals(2, owner.slotIndex)
        assertFalse(owner.unbind(release = true))
        assertEquals(-1, owner.slotIndex)
    }

    @Test
    fun initialFramesRequireFreshIdentityBindingsAndNeverUseFallback() {
        slots.recordFrame("slot0", 33f, 50f)
        slots.recordFrame("slot1", 41f, 60f)
        slots.owners.getValue(1).boundRow = 4
        assertTrue(measure(initial = true, horizontal = true, fallback = 90f))
        assertEquals(listOf(0 to 33f), resized)
        assertEquals(listOf(13f to 83f), layouts)
        slots.owners.getValue(1).boundRow = 1
        assertFalse(measure(initial = true, horizontal = true))
        assertEquals(20f, metrics.rowExtentDp(1), 0f)
        assertTrue(measure(initial = false, horizontal = true))
        assertEquals(41f, metrics.rowExtentDp(1), 0f)
    }

    @Test
    fun dynamicSweepCombinesCorrectionsAndReusesCachedExtentForRecycledRows() {
        slots.recordFrame("slot0", 200f, 32f)
        slots.recordFrame("slot1", 200f, 15f)
        slots.recordFrame("slot1", 200f, Float.NaN)
        assertTrue(measure(initial = false, fallback = 22f))
        assertEquals(listOf(0 to 32f, 1 to 15f, 2 to 22f), resized)
        assertEquals(listOf(9f to 79f), layouts)
        assertFalse(measure(initial = false, fallback = 22f))
        assertEquals(1, layouts.size)
        slots.owners.getValue(0).boundRow = 8
        assertTrue(measure(initial = false, fallback = 22f))
        assertEquals(8 to 32f, resized.last())
        assertEquals(0f to 70f, layouts.last())
        slots.forgetFrame("slot0")
        assertTrue(measure(initial = false, fallback = 22f))
        assertEquals(8 to 22f, resized.last())
    }

    @Test
    fun initialSweepDiscardsStaleFramesWhenDynamicHeightsAreOff() {
        slots.recordFrame("slot0", 50f, 70f)
        metrics.setFlags(0)
        assertFalse(measure(initial = true))
        metrics.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        assertFalse(measure(initial = true))
        slots.owners.getValue(1).isBound = false
        slots.owners.getValue(0).isBound = false
        slots.owners.getValue(2).boundRow = 12
        assertFalse(measure(initial = false, fallback = 40f))
        assertTrue(layouts.isEmpty())
    }

    @Test
    fun aRowIsNotHighOnlyWhenItsSlotShowsIt() {
        slots.recordFrame("slot0", 50f, 0f)
        val owner = slots.owners.getValue(0)
        assertTrue(measure(initial = false))
        assertEquals("the others have no frame", listOf(0 to 0f), resized)
        // The slot gets row 8, and JavaScript has not drawn it yet.
        owner.boundRow = 8
        slots.bound(owner)
        assertFalse(measure(initial = false))
        assertTrue(slots.refused && !metrics.isMeasured(8))
        slots.beginTurn()
        assertTrue("row 8 is not high either, so no frame came", measure(initial = false))
        assertTrue(!slots.refused && metrics.isMeasured(8))
        owner.boundRow = 9
        slots.bound(owner)
        slots.recordFrame("slot0", 50f, 0f)
        assertTrue("a frame after the bind", measure(initial = false))
        assertEquals(3, metrics.emptyRows)
    }

    @Test
    fun beforeJavaScriptASlotShowsTheRowWithItsNumber() {
        slots.waitsForJs = true
        slots.owners.getValue(1).boundRow = 8
        for (i in 0..2) slots.recordFrame("slot$i", 50f, if (i == 0) 30f else 0f)
        for (owner in slots.owners.values) slots.bound(owner)
        assertTrue(measure(initial = false))
        assertEquals("not row 8, whose slot shows row 1", setOf(0 to 30f, 2 to 0f), resized.toSet())
        val told = mutableListOf<Pair<Int, Int>>()
        slots.tellRows { slot, row ->
            assertTrue("until all are told", slots.waitsForJs)
            told += slot to row
        }
        assertEquals(listOf(1 to 8), told)
        assertFalse(measure(initial = false))
        slots.recordFrame("slot1", 50f, 40f)
        assertTrue("JavaScript drew it", measure(initial = false))
        assertEquals(8 to 40f, resized.last())
    }

    @Test
    fun aRowTakesAFreeSlotThenOneThatIsNotOnTheScreenAndNeverOneOfAVisibleRow() {
        val view = Owner(-1, -1, false)
        slots.owners.remove(1)
        assertEquals(1, slots.slotFor(2, view, { false }) { true })
        slots.owners[1] = Owner(1)
        assertEquals(1, slots.slotFor(2, view, { false }) { it.slotIndex == 1 })
        assertEquals("all three are on the screen", -1, slots.slotFor(2, view, { false }) { false })
        assertEquals("the farthest", 2, slots.slotFor(0, slots.owners.getValue(0), { false }) { true })
        val isEmpty = { row: Int -> row == 1 || row == 7 }
        assertEquals("the empty row 1 gives its slot", 1, slots.slotFor(2, view, isEmpty) { false })
        assertEquals("an empty row takes none from the screen", -1, slots.slotFor(7, view, isEmpty) { false })
        assertEquals(2, slots.slotFor(7, view, isEmpty) { it.slotIndex == 2 })
        assertEquals("a row that lost its slot looks again", 1, slots.slotFor(2, view, isEmpty, again = true) { false })
        assertEquals("and takes none of a row with a height", -1, slots.slotFor(2, view, { false }, again = true) { false })
    }
}
