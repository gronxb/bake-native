package com.bakenative

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** `docs/design/list-place/cases.json`: what Chromium does when rows come or go. The core chose the row in `keep`. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeListPlaceTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val table = JSONObject(File("../../../docs/design/list-place/cases.json").readText())
    private val viewport = table.getDouble("viewport").toFloat()
    private val cases = table.objects("cases")
    /** The same with rows that are 0 high. */
    private val zero = JSONObject(File("../../../docs/design/list-place/zero.json").readText())

    private fun JSONObject.objects(name: String) = getJSONArray(name).let { all -> List(all.length()) { all.getJSONObject(it) } }

    private fun JSONArray.floats() = List(length()) { getDouble(it).toFloat() }

    private fun heightsAfter(case: JSONObject, edits: IntArray): List<Float> {
        val changed = case.getJSONObject("changed")
        val old = case.getJSONArray("rows").floats().mapIndexed { i, h -> changed.optDouble("$i", h.toDouble()).toFloat() }
        val added = ArrayDeque(case.getJSONArray("added").floats())
        val next = ArrayList<Float>()
        var from = 0
        for (e in edits.indices step 3) {
            next += old.subList(from, edits[e])
            repeat(edits[e + 2]) { next += added.removeFirst() }
            from = edits[e] + edits[e + 1]
        }
        return next + old.subList(from, old.size)
    }

    private fun offsetAfter(case: JSONObject, keep: (JSONArray) -> Pair<Int, Int>): Float {
        val rows = case.getJSONArray("rows").floats()
        val start = when (case.getString("start")) {
            "inverted" -> LIST_FLAG_INVERTED
            "end" -> LIST_FLAG_STICKY_BOTTOM
            else -> 0
        }
        val list = BakeListMetrics()
        list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or start)
        list.setViewportExtent(viewport)
        list.setConfig(rows.size, 50f)
        rows.forEachIndexed { row, height -> list.recordMeasuredExtent(row, height) }
        list.onUserScroll(case.getDouble("offset").toFloat())
        val edits = case.getJSONArray("edits").floats().map { it.toInt() }.toIntArray()
        val next = heightsAfter(case, edits)
        val (old, new) = keep(case.getJSONArray("keep"))
        if (edits.isNotEmpty()) list.applyRows(BakeListRows(1, edits, old, new), next.size)
        list.setConfig(next.size, 50f)
        next.forEachIndexed { row, height -> list.recordMeasuredExtent(row, height) }
        return list.currentScrollOffsetDp
    }

    @Test
    fun theListIsWhereChromiumHasIt() {
        assertEquals("SETUP", viewport, zero.getDouble("viewport").toFloat(), 0f)
        for (case in cases + zero.objects("cases")) {
            val offset = offsetAfter(case) { it.getInt(0) to it.getInt(1) }
            val name = "${case.getString("start")}: ${case.getString("name")}"
            assertEquals(name, case.getDouble("expected").toFloat(), offset, 0.01f)
        }
    }

    @Test
    fun aListThatOnlyKeepsItsOffsetFailsTheTable() {
        val failing = cases.count { case -> offsetAfter(case) { -1 to -1 } != case.getDouble("expected").toFloat() }
        assertTrue("$failing cases", failing >= 20)
    }

    @Test
    fun rowsThatGetTheirHeightAfterScrollToIndexLeaveThatRowWhereItIs() {
        for (start in listOf(LIST_FLAG_STICKY_BOTTOM, LIST_FLAG_INVERTED)) for (rowsFirst in listOf(false, true)) {
            val list = BakeListMetrics()
            list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or start)
            list.setViewportExtent(viewport)
            list.setConfig(30, 50f)
            // A new message comes at the end. In an `inverted` list the end is row 0, and row 12 becomes row 13.
            val inverted = start == LIST_FLAG_INVERTED
            val target = if (inverted) 13 else 12
            val edits = intArrayOf(if (inverted) 0 else 30, 0, 1)
            if (rowsFirst) {
                list.applyRows(BakeListRows(1, edits, -2, -2), 31)
                list.onProgrammaticScroll(list.scrollOffsetForIndexDp(target))
            } else {
                list.onProgrammaticScroll(list.scrollOffsetForIndexDp(12))
                val row = if (inverted) 12 else 15
                list.applyRows(BakeListRows(1, edits, row, if (inverted) row + 1 else row), 31)
            }
            for (row in 10..17) list.recordMeasuredExtent(row, 70f)
            // An `inverted` list holds the lower edge of the row at its own lower edge.
            val top = list.rowTopDp(target) - list.currentScrollOffsetDp
            assertEquals("$start, rows first $rowsFirst", if (inverted) viewport - 70f else 0f, top, 0.01f)
        }
    }

    /** The host applies the flags of a commit before its rows. A row of 28 comes behind the one that was tapped. */
    @Test
    fun aListThatStopsBeingStickyInTheCommitThatAddsARowKeepsItsRows() {
        for ((offset, tapped) in listOf(800f to 18, 1500f to 35)) {
            val list = BakeListMetrics()
            list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM)
            list.setViewportExtent(500f)
            list.setConfig(40, 100f)
            for (row in 0 until 40) list.recordMeasuredExtent(row, 50f)
            list.onUserScroll(offset)
            fun top(row: Int) = list.rowTopDp(row) - list.currentScrollOffsetDp
            val before = top(tapped)
            val upper = (offset / 50f).toInt()

            list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
            list.applyRows(BakeListRows(1, intArrayOf(tapped + 1, 0, 1), upper, upper), 41)
            list.setConfig(41, 100f)
            assertEquals("from $offset, before the new row is measured", before, top(tapped), 0.01f)
            list.recordMeasuredExtent(tapped + 1, 28f)
            assertEquals("from $offset", before, top(tapped), 0.01f)
            assertEquals("from $offset, the row below", before + 78f, top(tapped + 2), 0.01f)
        }
    }

    /** `docs/design/list-place/hold.json`: which change of the rows ends the hold after a scroll of the app. */
    @Test
    fun theHoldEndsWhenRowsComeOrGoBetweenTheUpperRowAndTheKeptOne() {
        val hold = JSONObject(File("../../../docs/design/list-place/hold.json").readText())
        fun number(name: String) = hold.getDouble(name).toFloat()
        fun JSONObject.ints(name: String) = getJSONArray(name).floats().map { it.toInt() }
        val all = hold.getJSONArray("cases")
        val wrong = (0 until all.length()).map { all.getJSONObject(it) }.mapNotNull { case ->
            val list = BakeListMetrics()
            list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM)
            list.setViewportExtent(number("viewport"))
            list.setConfig(hold.getInt("rows"), number("estimate"))
            list.onProgrammaticScroll(list.scrollOffsetForIndexDp(hold.getInt("upper")))
            // The scroll is over when each row in view has its height. Before that `goals.json` holds.
            val upper = hold.getInt("upper")
            val inView = (number("viewport") / number("estimate")).toInt()
            for (row in upper until upper + inView) assertTrue(list.recordSameExtent(row, number("estimate")))
            val (old, new) = case.ints("keep")
            val rows = BakeListRows(1, case.ints("edits").toIntArray(), old, new)
            val count = rows.countAfter(hold.getInt("rows"))
            list.applyRows(rows, count)
            list.setConfig(count, number("estimate"))
            fun top(row: Int) = list.rowTopDp(row) - list.currentScrollOffsetDp
            val visible = (0 until count).filter { top(it) + number("estimate") > 0f && top(it) < number("viewport") }
            for (row in visible) list.recordMeasuredExtent(row, number("height"))
            val holds = case.getBoolean("holds")
            val want = if (holds) 0f else number("viewport") - number("height")
            val got = top(case.ints("stays")[1])
            if (kotlin.math.abs(got - want) < 0.01f) null else "${case.getString("name")}: $got, not $want"
        }
        assertEquals(emptyList<String>(), wrong)
        assertEquals(13, all.length())
    }

    @Test
    fun aRowThatIsNotHighTakesNoPlaceAndIsMeasuredAgain() {
        val list = BakeListMetrics()
        list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        list.setViewportExtent(viewport)
        list.setConfig(30, 50f)
        for (row in 3..5) assertTrue(list.recordMeasuredExtent(row, 0f).changed)
        assertTrue("once", !list.recordMeasuredExtent(3, 0f).changed)
        assertEquals(27 * 50f, list.totalExtentDp(), 0.01f)
        list.measureAgain(0, Int.MAX_VALUE)
        assertEquals("only the empty ones", listOf(3, 4, 5), (0 until 6).filter { list.isMeasured(it).not() && list.rowExtentDp(it) == 0f })
        assertEquals("they keep their height", 27 * 50f, list.totalExtentDp(), 0.01f)
        for (row in 3..5) list.recordMeasuredExtent(row, 0f)
        assertEquals(3 to 0, list.emptyRows to list.markedRows)
        list.recordMeasuredExtent(4, 20f)
        assertEquals("the rows next to it may have grown with it", 2 to 2, list.emptyRows to list.markedRows)
        list.applyRows(BakeListRows(1, intArrayOf(0, 0, 2, 5, 1, 0), 0, 2), 31)
        assertEquals("row 3 is row 5 now, and row 5 went", 1 to 1, list.emptyRows to list.markedRows)
        list.setConfig(5, 50f)
        assertEquals(0 to 0, list.emptyRows to list.markedRows)
        assertEquals(250f, list.totalExtentDp(), 0.01f)
    }

    @Test
    fun aRowThatGetsEmptyOrGrowsByHalfADpHasAnotherHeight() {
        val list = BakeListMetrics()
        list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        list.setViewportExtent(80f)
        list.setConfig(3, 40f)
        list.recordMeasuredExtent(1, 0f)
        for (height in listOf(0.5f, 0f)) {
            assertTrue("$height", list.recordMeasuredExtent(1, height).changed)
            assertEquals(height, list.rowExtentDp(1), 0f)
            assertEquals(if (height == 0f) 1 else 0, list.emptyRows)
        }
        assertTrue("half a dp alone is no change", !list.recordMeasuredExtent(2, 40.5f).changed)
    }

    @Test
    fun aRowThatWentHasNoNewIndex() {
        val rows = BakeListRows(1, intArrayOf(1, 0, 2, 5, 2, 0), 0, 0)
        assertEquals(listOf(0, 3, 6, -1, -1, 7), listOf(0, 1, 4, 5, 6, 7).map { rowAfter(rows.edits, it) })
        assertEquals(10, rows.countAfter(10))
    }

    @Test
    fun heightsMoveWithTheirRows() {
        val rows = BakeListRows(1, intArrayOf(1, 0, 2, 5, 2, 0), 0, 0)
        val old = FloatArray(8) { it + 1f }
        assertEquals(listOf(1f, 0f, 0f, 2f, 3f, 4f, 5f, 8f), rows.move(old, 8).toList())
        assertEquals(listOf(1f, 0f, 0f, 2f, 3f, 4f, 5f, 8f, 0f, 0f), rows.move(old, 10).toList())
        assertEquals(listOf(1f, 0f, 0f, 2f, 3f), rows.move(old, 5).toList())
        assertEquals("not every row was measured", listOf(1f, 0f, 0f, 2f, 3f), rows.move(old.copyOf(3), 5).toList())
    }

    @Test
    fun aRowAsHighAsTheEstimateIsMeasuredToo() {
        val list = BakeListMetrics()
        list.setFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        list.setViewportExtent(200f)
        list.setConfig(300, 50f)
        assertTrue(list.recordSameExtent(200, 50f))
        assertTrue(list.isMeasured(200) && !list.isMeasured(199) && !list.isMeasured(299))
        assertEquals("a row that changes its height says so and stays as it is", false, list.recordSameExtent(201, 70f))
        assertTrue(!list.isMeasured(201))
        list.recordMeasuredExtent(201, 70f)
        list.setConfig(201, 50f)
        list.setConfig(300, 60f)
        assertTrue("a row that went is no measured one when the list grows", !list.isMeasured(201))
        assertEquals(299 * 60f + 50f, list.totalExtentDp(), 0.1f)
    }
}
