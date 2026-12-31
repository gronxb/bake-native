package com.bakenative

import android.app.Activity
import androidx.recyclerview.widget.ListUpdateCallback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Rows that are 0 high cost no object while the last row streams, and a choice makes an array only when it is another one. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ListEmptyRowsAllocationTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val bean = allocationCounter()
    private var choices = 0
    private var changed = 0

    @Volatile private var kept: Any? = null

    private val firstOfEachRun = BakeEmptyRowChoice { runs, _, runCount, _, _, _, _, _, _, _, _, out ->
        choices++
        for (i in 0 until runCount) out[i] = runs[2 * i]
        // No run is near.
        out.fill(0, runCount, runCount + 2)
        runCount
    }

    private val changes = object : ListUpdateCallback {
        override fun onInserted(position: Int, count: Int) { changed++ }
        override fun onRemoved(position: Int, count: Int) { changed++ }
        override fun onMoved(from: Int, to: Int) = error("no row moves")
        override fun onChanged(position: Int, count: Int, payload: Any?) = error("no row changes")
    }

    /** [closed] rows that are 0 high, then 200 of 20. No layout runs: only our own part is counted. */
    private fun list(closed: Int) = BakeRecyclerList(activity).apply {
        emptyRows.choice = firstOfEachRun
        metrics.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        metrics.setConfig(closed + 200, 50f)
        metrics.setViewportExtent(200f)
        for (row in 0 until closed + 200) metrics.recordMeasuredExtent(row, if (row < closed) 0f else 20f)
        emptyRows.sync(0f, changes, null)
    }

    private fun bytes(turn: () -> Unit): Double {
        repeat(2_000) { turn() }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            var i = 0
            while (i < 500) {
                turn()
                i++
            }
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 500.0
    }

    /** The last row gets another item and another height, as in a chat. */
    private fun stream(list: BakeRecyclerList): Double {
        val last = list.metrics.itemCount - 1
        val item = intArrayOf(last, last + 1)
        var high = false
        return bytes {
            high = !high
            list.applyItems(item)
            list.metrics.recordMeasuredExtent(last, if (high) 30f else 20f)
            list.emptyRows.measured()
        }
    }

    @Test
    fun aRowThatStreamsMakesNoObjectForTheClosedRows() {
        val beside = list(400)
        assertEquals("SETUP: the empty rows", 400, beside.metrics.emptyRows)
        choices = 0
        val closed = stream(beside)
        val alone = stream(list(0))
        println("a streamed change: $closed B beside 400 closed rows, $alone B without them")
        assertEquals("choices", 0, choices)
        assertEquals("bytes for the closed rows", 0.0, closed - alone, 0.0)
    }

    @Test
    fun aChoiceOfTheSameRowsMakesNoObject() {
        val list = list(400)
        val shown = list.metrics.shownRows
        assertEquals("SETUP: 1 closed row and 200 others", 201, shown?.size)
        choices = 0
        changed = 0
        val same = bytes {
            list.metrics.emptyRowsChanged = true
            list.emptyRows.sync(0f, changes, null)
        }
        val planted = bytes {
            list.metrics.emptyRowsChanged = true
            list.emptyRows.sync(0f, changes, null)
            kept = Any()
        }
        println("a choice of the same rows: $same B, with one object $planted B")
        assertTrue("SETUP: it chose", choices > 0)
        assertEquals("the items are told nothing", 0, changed)
        assertTrue("the same array", shown === list.metrics.shownRows)
        assertEquals("bytes of one choice", 0.0, same, 0.0)
        assertTrue("SETUP: one object more is seen", planted - same >= 16.0)
    }
}
