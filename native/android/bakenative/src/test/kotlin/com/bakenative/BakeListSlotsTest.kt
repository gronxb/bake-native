package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListSlotsTest {
    private class Owner(
        override var slotIndex: Int,
        override var boundRow: Int = slotIndex,
        override var isBound: Boolean = true,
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
    fun boundOwnersFollowTheirSlotsAndOthersStay() {
        slots.owners.getValue(1).unbind()
        assertEquals(setOf(ListRowMove(0, 1), ListRowMove(2, 0)), slots.follow(intArrayOf(1, 2, 0), 3)?.toSet())
        assertEquals(listOf(1, -1, 0), (0..2).map { slots.owners.getValue(it).boundRow })
    }

    @Test
    fun anOwnerWithoutARowOfItsOwnChangesNothing() {
        for (rows in listOf(intArrayOf(1, 1, 0), intArrayOf(0, 1, 3), intArrayOf(0, 1), intArrayOf(0, -1, 2))) {
            assertEquals(null, slots.follow(rows, 3))
            assertEquals(listOf(0, 1, 2), (0..2).map { slots.owners.getValue(it).boundRow })
        }
    }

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
        slots.recordFrame("slot1", 50f, 0f)
        slots.owners.getValue(0).isBound = false
        slots.owners.getValue(2).boundRow = 12
        assertFalse(measure(initial = false, fallback = 40f))
        assertTrue(layouts.isEmpty())
    }
}
