package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** What a list tells the core, without a view: 10 rows of 40 in a box of 300 by 120. */
class BakeListReportsTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val metrics = BakeListMetrics()
    private val box = object : BakeListBox {
        override var horizontal = false
        override val widthDp = 300f
        override val heightDp = 120f
        override val edges = BakeListEdges()
    }
    private val said = mutableListOf<String>()
    private val reports = BakeListReports(metrics, box).apply {
        onSlotLayout = { slot, row, x, y -> said += "slot $slot row $row at $x,$y" }
        onContentSize = { w, h -> said += "content $w,$h" }
        onScrollOffset = { x, y -> said += "offset $x,$y" }
        onScrollEvent = { x, y, w, h, vpW, vpH, end -> said += "event $x,$y of $w,$h in $vpW,$vpH end $end" }
    }

    private fun rows(horizontal: Boolean) {
        box.horizontal = horizontal
        metrics.setViewportExtent(if (horizontal) box.widthDp else box.heightDp)
        metrics.setConfig(10, 40f)
    }

    @Test
    fun aVerticalListSpeaksAlongY() {
        rows(horizontal = false)
        reports.bound(2, 3)
        reports.contentSize()
        reports.scrollOffset(50f)
        reports.scrollEvent(50f)
        assertEquals(
            listOf(
                "slot 2 row 3 at 0.0,120.0",
                "content 300.0,400.0",
                "offset 0.0,50.0",
                "event 0.0,50.0 of 300.0,400.0 in 300.0,120.0 end false",
            ),
            said,
        )
    }

    @Test
    fun aHorizontalListSpeaksAlongX() {
        rows(horizontal = true)
        reports.bound(2, 3)
        reports.contentSize()
        reports.scrollOffset(100f)
        reports.scrollEvent(100f)
        assertEquals(
            listOf(
                "slot 2 row 3 at 120.0,0.0",
                "content 400.0,120.0",
                "offset 100.0,0.0",
                "event 100.0,0.0 of 400.0,120.0 in 300.0,120.0 end true",
            ),
            said,
        )
    }

    @Test
    fun aSlotWithoutARowIsAtMinusOne() {
        rows(horizontal = false)
        reports.unbound(4)
        assertEquals(listOf("slot 4 row -1 at 0.0,0.0"), said)
    }

    @Test
    fun aHostWithoutPlacesHearsTheRowOnly() {
        rows(horizontal = false)
        reports.onSlotLayout = null
        reports.onSlotRow = { slot, row -> said += "slot $slot row $row" }
        reports.bound(1, 5)
        reports.unbound(1)
        assertEquals(listOf("slot 1 row 5", "slot 1 row -1"), said)
    }

    @Test
    fun theSameScrollIsOneEvent() {
        rows(horizontal = false)
        reports.scrollEvent(50f)
        reports.scrollEvent(50f)
        reports.scrollEvent(51f)
        assertEquals(2, said.size)
    }
}
