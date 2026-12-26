package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Slots and rows without a view: 12 rows of 20 in a viewport of 50, with 3 slots. */
class BakeListBinderTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private class Owner(
        override var slotIndex: Int = -1,
        override var boundRow: Int = -1,
        override var isBound: Boolean = false,
        override var boundAt: Int = 0,
    ) : BakeSlotOwner

    private val metrics = BakeListMetrics().apply {
        setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        setViewportExtent(50f)
        setConfig(12, 20f)
    }
    private val pool = BakeListSlots<String, Owner>().apply { for (i in 0..2) insert(i, "slot$i") }
    private val reports = BakeListReports(metrics, object : BakeListBox {
        override val horizontal = false
        override val widthDp = 100f
        override val heightDp = 50f
        override val edges = BakeListEdges()
    })
    private var looks = 0
    private val emptyRows = BakeListEmptyRows(metrics, pool, { looks++ }, { false }, {})
    private val offscreen = mutableSetOf<Owner>()
    private val told = mutableListOf<String>()
    private val binder = BakeListBinder(
        pool, metrics, reports, emptyRows,
        attach = { slot, _ -> told += "attach $slot" },
        isOffscreen = { it in offscreen },
    ).apply {
        onBind = { slot, row -> told += "js $slot shows $row" }
        onUnbind = { slot -> told += "js $slot shows none" }
    }

    init {
        reports.onSlotLayout = { slot, row, _, y -> told += "core $slot: $row at $y" }
    }

    private fun news() = told.toList().also { told.clear() }

    @Test
    fun aRowGetsAFreeSlotAndTheCoreHearsOfItBeforeJavaScript() {
        assertTrue(binder.bind(Owner(), 4))
        assertEquals(listOf("attach slot0", "core 0: 4 at 80.0", "js 0 shows 4"), news())
    }

    @Test
    fun aViewKeepsItsSlotForItsNextRow() {
        val view = Owner()
        binder.bind(view, 4)
        news()
        binder.recycled(view)
        assertEquals(listOf("core 0: -1 at 0.0", "js 0 shows none"), news())
        binder.recycled(view)
        assertEquals("only once", emptyList<String>(), news())
        binder.bind(view, 5)
        assertEquals(listOf("core 0: 5 at 100.0", "js 0 shows 5"), news())
    }

    @Test
    fun aRowWithoutAFreeSlotTakesTheOneOfAViewThatIsNotLaidOut() {
        val views = List(3) { Owner() }
        views.forEachIndexed { row, view -> binder.bind(view, row) }
        news()
        offscreen += views[1]
        binder.bind(Owner(), 3)
        assertEquals(
            listOf("core 1: -1 at 0.0", "js 1 shows none", "attach slot1", "core 1: 3 at 60.0", "js 1 shows 3"), news(),
        )
        assertEquals(listOf(-1, -1, false), listOf(views[1].slotIndex, views[1].boundRow, views[1].isBound))
    }

    @Test
    fun aRowTakesNoSlotOfAnotherRowOnTheScreen() {
        val views = List(3) { Owner() }
        views.forEachIndexed { row, view -> binder.bind(view, row) }
        news()
        assertFalse(binder.bind(Owner(), 3))
        assertEquals(emptyList<String>(), news())
        assertEquals(listOf(0, 1, 2), views.map { it.boundRow })
    }

    @Test
    fun anEmptyRowTakesNoSlotOfARowOnTheScreen() {
        metrics.recordMeasuredExtent(3, 0f, 0f)
        val views = List(3) { Owner() }
        views.forEachIndexed { row, view -> binder.bind(view, row) }
        news()
        assertFalse(binder.bind(Owner(), 3))
        assertEquals(emptyList<String>(), news())
    }

    @Test
    fun theRowsThatWentLoseTheirSlotsAndTheOthersAreReportedAgain() {
        List(3) { Owner() }.forEachIndexed { row, view -> binder.bind(view, row) }
        news()
        binder.unbindAll(fromRow = 2)
        assertEquals(listOf("core 2: -1 at 0.0", "js 2 shows none"), news())
        binder.report()
        assertEquals(listOf("core 0: 0 at 0.0", "core 1: 1 at 20.0", "core 2: -1 at 0.0"), news())
        binder.unbindAll()
        assertEquals(listOf("js 0 shows none", "js 1 shows none"), news().filter { it.startsWith("js") })
    }

    /** Slot 1 gets another row while JavaScript draws the one in slot 0. */
    @Test
    fun aRowThatGetsItsSlotWhileJavaScriptStartsIsNotLost() {
        val views = List(3) { Owner() }
        views.forEachIndexed { slot, view -> binder.bind(view, if (slot == 2) 2 else slot + 5) }
        pool.waitsForJs = true
        news()
        val drawn = mutableListOf<Pair<Int, Int>>()
        binder.onBind = { slot, row ->
            drawn += slot to row
            if (drawn.size == 1) binder.bind(views[1], 9)
        }
        binder.jsListens()
        assertEquals("the last row that JavaScript heard for each slot", mapOf(0 to 5, 1 to 9), drawn.toMap())
        assertFalse("slot 2 shows its own row", drawn.any { it.first == 2 })
        assertFalse(pool.waitsForJs)
        assertTrue(looks > 0)
    }
}
