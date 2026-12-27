package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** What a list of 100 rows of 20 with 3 slots asks JavaScript for. Rows 0 to 2 have the slots. */
class BakeListSlotNeedTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private class Owner(
        override var slotIndex: Int,
        override var boundRow: Int = slotIndex,
        override var isBound: Boolean = true,
        override var boundAt: Int = 0,
    ) : BakeSlotOwner

    private val metrics = BakeListMetrics().apply {
        setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        setConfig(100, 20f)
    }
    private val slots = BakeListSlots<String, Owner>()
    private val told = mutableListOf<Pair<Int, Int>>()
    private val need = BakeListSlotNeed(metrics, slots).apply { listener = { { slot, row -> told += slot to row } } }

    init {
        for (i in 0..2) {
            slots.insert(i, "slot$i")
            slots.owners[i] = Owner(i)
            metrics.recordMeasuredExtent(i, 20f, 0f)
        }
    }

    private fun look(vararg bare: Int) {
        need.startLook()
        bare.forEach { need.visit(it, hasSlot = false) }
        need.ask()
    }

    private fun news() = told.toList().also { told.clear() }

    @Test
    fun theLastSlotComesFirstAndOneNeedIsAskedForOnce() {
        look(3, 4, 5)
        assertEquals(listOf(5 to 5, 4 to 4, 3 to 3), news())
        look(3, 4, 5)
        look(7, 8)
        assertEquals("not more slots than before", emptyList<Pair<Int, Int>>(), news())
        look(7, 8, 9, 10)
        assertEquals("a larger view", listOf(6 to 10, 5 to 9, 4 to 8, 3 to 7), news())
        need.forget()
        look(7)
        assertEquals("JavaScript heard nothing before", listOf(3 to 7), news())
    }

    @Test
    fun itWaitsUntilTheRowsWithASlotHaveTheirHeights() {
        slots.owners.getValue(2).boundRow = 9
        look(3)
        assertFalse(need.isDue())
        metrics.recordMeasuredExtent(9, 20f, 0f)
        assertTrue(need.isDue())
        slots.waitsForJs = true
        look(3)
        assertEquals("before JavaScript", emptyList<Pair<Int, Int>>(), news())
        slots.waitsForJs = false
        look(3)
        assertEquals(listOf(3 to 3), news())
    }

    @Test
    fun aClosedRunNeedsOneSlotHoweverManyRowsItHas() {
        for (row in 5..20) metrics.recordMeasuredExtent(row, 0f, 0f)
        need.startLook()
        need.visit(5, hasSlot = false)
        need.visit(6, hasSlot = true)
        need.ask()
        assertEquals("one row of the run has a slot", emptyList<Pair<Int, Int>>(), news())
        look(4, 5, 6, 7, 21)
        assertEquals(listOf(5 to 21, 4 to 5, 3 to 4), news())
    }

    @Test
    fun aClosedRunNearTheScreenNeedsOneToo() {
        for (row in listOf(5, 40, 60)) metrics.recordMeasuredExtent(row, 0f, 0f)
        need.closedRuns(intArrayOf(5, 40, 60), 2)
        slots.owners.getValue(1).boundRow = 5
        look(3)
        assertEquals("row 5 has a slot", listOf(5 to 60, 4 to 40, 3 to 3), news())
        need.forget()
        look(3, 40)
        assertEquals("row 40 is counted once", listOf(5 to 60, 4 to 40, 3 to 3), news())
        need.noClosedRuns()
        look(3, 40)
        assertFalse(need.isDue())
    }

    @Test
    fun aNewSlotGoesToTheRowThatItWasNamedFor() {
        look(3, 4)
        assertEquals("not there yet", -1, need.slotFor(4))
        for (i in 3..4) slots.insert(i, "slot$i")
        assertEquals(listOf(3, 4, -1), listOf(3, 4, 7).map(need::slotFor))
        slots.owners[4] = Owner(4)
        assertEquals("another row has it", -1, need.slotFor(4))
        need.endLook()
        assertEquals(-1, need.slotFor(3))
    }

    /** JavaScript renders at the first bind: the list has given the slots their rows when the other binds would come. */
    @Test
    fun aRenderInsideTheAskEndsIt() {
        need.listener = { { slot, row ->
            told += slot to row
            for (i in slots.items.size..slot) slots.insert(i, "slot$i")
        } }
        look(3, 4, 5)
        assertEquals(listOf(5 to 5), news())
    }

    /** The number above the last slot has its own meaning. */
    @Test
    fun aListHasNoMoreSlotsThanNumbers() {
        metrics.setConfig(200_000, 20f)
        need.startLook()
        for (row in 3 until 100_000) need.visit(row, hasSlot = false)
        need.ask()
        assertEquals(LIST_ASKS_FOR_ITEMS - 1 - 3, told.size)
        assertEquals(LIST_ASKS_FOR_ITEMS - 2, told.first().first)
        assertFalse(need.isDue())
    }

    /** The same rows have the same answer, also when their number says that more slots could be needed. */
    @Test
    fun theCoreIsAskedOnceForTheSameRows() {
        val questions = countQuestions()
        metrics.recordMeasuredExtent(5, 0f, 0f)
        need.closedRuns(intArrayOf(5), 1)
        repeat(5) { look(5) }
        assertEquals("row 5 is laid out, and its run is near the screen", listOf(3 to 5), news())
        assertEquals("questions", 1, questions())
        look(5, 21)
        assertEquals("one more row", listOf(4 to 21, 3 to 5), news())
        assertEquals("questions", 2, questions())
        need.forget()
        look(5, 21)
        assertEquals("JavaScript heard nothing before", listOf(4 to 21, 3 to 5), news())
        assertEquals("questions", 3, questions())
    }

    @Test
    fun theCoreIsAskedOnceForMoreRowsThanNumbers() {
        val questions = countQuestions()
        metrics.setConfig(200_000, 20f)
        repeat(3) {
            need.startLook()
            for (row in 3 until 70_000) need.visit(row, hasSlot = false)
            need.ask()
        }
        assertEquals(LIST_ASKS_FOR_ITEMS - 1 - 3, told.size)
        assertEquals("questions", 1, questions())
    }

    /** How often the core is asked from now on. [CoreListGoals] takes the counter away again. */
    private fun countQuestions(): () -> Int {
        var questions = 0
        val core = BakeListSlotNeedRule.core
        BakeListSlotNeedRule.core = BakeListSlotNeedRule.Core { laidOut, count, closed, short, slots, asked ->
            questions++
            core.ask(laidOut, count, closed, short, slots, asked)
        }
        return { questions }
    }
}
