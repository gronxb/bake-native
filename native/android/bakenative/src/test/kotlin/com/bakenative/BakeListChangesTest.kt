package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class BakeListChangesTest {
    @get:Rule val coreListGoals = CoreListGoals()

    @Test
    fun resetAndReadinessTakePriorityOverIncrementalChanges() {
        fun change(count: Int, primed: Boolean = true, ready: Boolean = true, rotate: Boolean = false, resize: Boolean = false) =
            listConfigChange(4, count, primed, ready, rotate, resize)
        assertEquals(ListConfigChange.EMPTY, change(0, ready = false))
        assertEquals(ListConfigChange.WAIT, change(5, ready = false, rotate = true))
        assertEquals(ListConfigChange.RESET, change(4, primed = false))
        assertEquals(ListConfigChange.RESET, change(3, rotate = true))
        assertEquals(ListConfigChange.RESET, change(7, resize = true))
        assertEquals(ListConfigChange.RESET, listConfigChange(0, 4, true, true, false, false))
        assertEquals(ListConfigChange.UNCHANGED, change(4))
        assertEquals(ListConfigChange.INSERT, change(7))
        assertEquals(ListConfigChange.REMOVE, change(2))
        for (inverted in listOf(false, true)) {
            assertEquals(if (inverted) 0 else 4, change(7).rangeStart(inverted, 4, 7))
            assertEquals(if (inverted) 0 else 2, change(2).rangeStart(inverted, 4, 2))
        }
    }

    @Test
    fun pinnedInsertCorrectsOnlyWhenLayoutMissesTheEndByMoreThanHalfADp() {
        val metrics = BakeListMetrics()
        metrics.setFlags(LIST_FLAG_STICKY_BOTTOM)
        metrics.setViewportExtent(100f)
        metrics.setConfig(8, 25f)
        val insert = ListConfigChange.INSERT
        assertEquals(100f, insert.anchor(metrics, true, 0f, 25f))
        assertEquals(100f, ListConfigChange.RESET.anchor(metrics, true, 0f, 25f))
        assertEquals(100f, ListConfigChange.REMOVE.anchor(metrics, true, 0f, 25f))
        assertTrue(insert.correctAfterLayout(true, metrics) { 99f })
        assertFalse(insert.correctAfterLayout(true, metrics) { 99.5f })
        assertFalse(insert.correctAfterLayout(false, metrics) { error("unpinned") })
        assertFalse(ListConfigChange.REMOVE.correctAfterLayout(true, metrics) { error("removed") })
    }

    @Test
    fun unpinnedInvertedHistoryKeepsItsAnchorWithoutResettingOnAlignmentChanges() {
        val metrics = BakeListMetrics()
        val insert = ListConfigChange.INSERT
        assertNull(insert.anchor(metrics, false, 1f, 20f))
        metrics.setFlags(LIST_FLAG_INVERTED)
        assertTrue(metrics.flagsNeedLayout(0, false))
        assertEquals(20f, insert.anchor(metrics, false, 1f, 20f))
        assertNull(insert.anchor(metrics, false, 1f, 1.5f))
        metrics.setFlags(LIST_FLAG_INVERTED or LIST_FLAG_ALIGN_END)
        assertFalse(metrics.flagsNeedLayout(LIST_FLAG_INVERTED, false))
        assertTrue(metrics.flagsNeedLayout(metrics.flags, true))
        assertTrue(metrics.flagsNeedLayout(metrics.flags or LIST_FLAG_DYNAMIC_HEIGHT, false))
        metrics.currentScrollOffsetDp = 15f
        assertNull(metrics.flagAnchor(false, false))
        assertEquals(15f, metrics.flagAnchor(true, false))
        assertEquals(15f, metrics.flagAnchor(false, true))
        assertEquals(0f, ListConfigChange.REMOVE.anchor(metrics, false, 15f, 15f))
    }

    @Test
    fun everyGeometryComponentAndTheEndFlagCanTriggerAnEvent() {
        for (axis in 0..5) {
            val events = BakeListScrollEvents()
            val values = FloatArray(6)
            fun sample(end: Boolean = false) =
                events.changed(values[0], values[1], values[2], values[3], values[4], values[5], end)
            assertTrue(sample())
            assertFalse(sample())
            values[axis] = 0.01f
            assertFalse(sample())
            values[axis] = 0.011f
            assertTrue(sample())
            assertTrue(sample(true))
            assertFalse(sample(true))
            assertTrue(sample(false))
        }
    }
}
