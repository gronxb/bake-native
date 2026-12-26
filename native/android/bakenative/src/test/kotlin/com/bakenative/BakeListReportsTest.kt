package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

/** What the core and JavaScript hear of a list of 10 rows of 50 in 300 x 200. No view is needed. */
class BakeListReportsTest {
    private class Owner(override var slotIndex: Int, override var boundRow: Int, override var isBound: Boolean = true) : BakeSlotOwner {
        override var boundAt = 0
    }

    private val metrics = BakeListMetrics().apply {
        setConfig(10, 50f)
        setViewportExtent(200f)
    }
    private val heard = ArrayList<Any>()
    private val reports = BakeListReports(metrics).apply {
        onSlotLayout = { slot, row, x, y -> heard += "slot $slot: row $row at $x, $y" }
        onContentSize = { w, h -> heard += "content $w x $h" }
        onScrollOffset = { x, y -> heard += "offset $x, $y" }
        onScrollEvent = { x, y, w, h, viewportW, viewportH, end -> heard.add(listOf(x, y, w, h, viewportW, viewportH, end)) }
    }

    private fun heard(tell: BakeListReports.() -> Unit): List<Any> {
        heard.clear()
        reports.tell()
        return heard.toList()
    }

    @Test
    fun aBoundSlotIsAtItsRowAndTheOthersAreNowhere() {
        val slots = BakeListSlots<String, Owner>()
        for (i in 0..3) slots.insert(i, "slot $i")
        slots.owners[0] = Owner(0, 3)
        slots.owners[1] = Owner(1, 4, isBound = false)
        slots.owners[2] = Owner(2, 10)
        val nowhere = (1..3).map { "slot $it: row -1 at 0.0, 0.0" }
        assertEquals(listOf("slot 0: row 3 at 0.0, 150.0") + nowhere, heard { slots(slots, false) })
        assertEquals(listOf("slot 0: row 3 at 150.0, 0.0") + nowhere, heard { slots(slots, true) })
    }

    @Test
    fun theContentIsLongAlongTheList() {
        assertEquals(listOf("content 300.0 x 500.0"), heard { content(false, 300f, 200f) })
        assertEquals(listOf("content 500.0 x 200.0"), heard { content(true, 300f, 200f) })
        assertEquals(listOf("offset 0.0, 70.0", "offset 70.0, 0.0"), heard { offset(70f, false); offset(70f, true) })
    }

    @Test
    fun aScrollIsToldOnceUntilItChanges() {
        val event = listOf(0f, 70f, 300f, 500f, 300f, 200f, false)
        assertEquals(listOf(event), heard { repeat(2) { scrolled(70f, false, 300f, 200f) } })
        assertEquals(listOf(listOf(0f, 300f, 300f, 500f, 300f, 200f, true)), heard { scrolled(300f, false, 300f, 200f) })
    }

    @Test
    fun theRowIsToldWhereNobodyWantsThePlace() {
        reports.onSlotLayout = null
        reports.onSlotRow = { slot, row -> heard += slot to row }
        assertEquals(listOf(0 to 3, 1 to -1), heard { bound(0, 3, false); unbound(1) })
        assertEquals(emptyList<Any>(), heard { forget(); bound(0, 3, false); content(false, 300f, 200f); scrolled(9f, false, 300f, 200f) })
    }
}
