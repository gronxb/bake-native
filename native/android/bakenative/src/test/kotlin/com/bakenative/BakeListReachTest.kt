package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** 60 rows of 40 in a viewport of 200, of which some are 0 high. */
class BakeListReachTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private fun metrics(empty: IntRange, flags: Int = 0) = BakeListMetrics().apply {
        setFlags(LIST_FLAG_DYNAMIC_HEIGHT or flags)
        setConfig(60, 40f)
        setViewportExtent(200f)
        for (row in empty) recordMeasuredExtent(row, 0f, 0f)
    }

    private fun BakeListMetrics.at(offset: Float, slots: Int, toChoose: Boolean = true) =
        BakeListReach(this).also { it.find(offset, slots, toChoose) }

    @Test
    fun aRunAboveIsReachedUpToAViewportAway() {
        // The rows 10 to 29 are at 400.
        val list = metrics(10..29)
        for ((offset, above) in listOf(400f to 0f, 480f to 80f, 600f to 200f, 640f to 0f)) {
            assertEquals("at $offset", above, list.at(offset, 24).above, 0f)
        }
        assertEquals("below, only the edge counts", 0f, list.at(150f, 24).below, 0f)
    }

    @Test
    fun aListThatHoldsItsLowerEdgeReachesDown() {
        val list = metrics(10..29, LIST_FLAG_INVERTED)
        // 40 rows with a height: row 9 begins at 1200, with the closed rows on its upper edge.
        val reach = list.at(900f, 24)
        assertEquals(0f to 100f, reach.above to reach.below)
        assertEquals("nothing above", 0f, list.at(1300f, 24).above, 0f)
    }

    @Test
    fun theRowsUpToTheRunAndTheOneBehindItHaveTheirSlotsFirst() {
        val list = metrics(10..29)
        // 5 rows in view and the one at the lower edge, 2 up to the run, and row 9.
        val reach = list.at(480f, 24)
        assertEquals(listOf(9, 0, false), listOf(reach.rows, reach.runsInView, reach.isCut))
        assertFalse("10 slots are enough", list.at(480f, 10).isCut)
        val short = list.at(480f, 9)
        assertEquals("9 are not", true to 0f, short.isCut to short.above)
    }

    @Test
    fun aRunCountsWithItsItems() {
        val list = metrics(10..29)
        list.shownRows = (0 until 60).filter { it !in 10..24 }.toIntArray()
        assertFalse(list.at(480f, 14, toChoose = false).isCut)
        assertTrue("5 closed rows are items", list.at(480f, 13, toChoose = false).isCut)
        assertEquals(1, list.at(300f, 24).runsInView)
    }

    @Test
    fun aRowIsLaidOutUpToTheRun() {
        val reach = metrics(10..29).at(480f, 24)
        val laidOut = (0 until 60).filter(reach::has)
        assertEquals((9..37).toList(), laidOut)
        assertFalse("a list without closed rows asks nothing", metrics(IntRange.EMPTY).at(480f, 24).has(12))
    }

    /** A layout takes all rows off first, so only this tells which of them it puts back. */
    @Test
    fun aListWithoutClosedRowsLaysOutTheRowsInView() {
        val list = metrics(IntRange.EMPTY)
        fun rowsAt(offset: Float) = list.at(offset, 3).let { reach -> (0 until 60).filter(reach::laysOut) }
        assertEquals("row 11 ends at the upper edge, and row 17 begins at the lower one", (12..16).toList(), rowsAt(480f))
        assertEquals((12..17).toList(), rowsAt(490f))
        assertEquals("with closed rows it is the reach", (9..37).toList(), metrics(10..29).at(480f, 24).let { reach -> (0 until 60).filter(reach::laysOut) })
    }
}
