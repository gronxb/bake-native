package com.bakenative

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The goal of a scroll without a view: 41 rows with an estimate of 40 in a viewport of 120. */
class BakeListGlideTest {
    private val metrics = BakeListMetrics()
    private val list = object : BakeListMover {
        override var offsetDp = 0f
        override var moves = false
        var jumps = 0
        var animations = 0
        private var animatedTo = 0f

        override fun jumpTo(offsetDp: Float) {
            jumps++
            this.offsetDp = offsetDp
        }

        override fun animateBy(distanceDp: Float) {
            animations++
            moves = true
            animatedTo = offsetDp + distanceDp
        }

        fun arrive() {
            moves = false
            offsetDp = animatedTo.coerceIn(0f, metrics.maxScrollDp())
        }
    }
    private val glide = BakeListGlide(metrics, list)

    private fun rows(flags: Int = 0) {
        metrics.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or flags)
        metrics.setViewportExtent(120f)
        metrics.setConfig(COUNT, 40f)
    }

    /** The rows in view get their heights. */
    private fun draw(height: Float) = draw { height }

    private fun draw(height: (Int) -> Float) {
        for (row in 0 until metrics.itemCount) {
            val top = metrics.rowTopDp(row)
            if (top >= list.offsetDp + 120f || top + metrics.rowExtentDp(row) <= list.offsetDp) continue
            list.offsetDp = metrics.recordMeasuredExtent(row, height(row), list.offsetDp).newScrollOffsetDp
        }
        glide.settle()
    }

    private fun scrollTo(row: Int, animated: Boolean) {
        val target = metrics.onProgrammaticScroll(metrics.scrollOffsetForIndexDp(row))
        glide.start(target, row, animated)
    }

    @Test
    fun aJumpGoesOnUntilTheRowsInViewAreMeasured() {
        rows()
        scrollTo(40, animated = false)
        assertEquals(1520f, list.offsetDp, 0f)
        assertTrue(glide.hasGoal)
        repeat(4) { draw(50f) }
        assertEquals(metrics.maxScrollDp(), list.offsetDp, 0.5f)
        assertFalse(glide.hasGoal)
    }

    @Test
    fun aJumpToTheEndGoesOnToTheNewEnd() {
        rows()
        glide.start(metrics.maxScrollDp(), BakeListGlide.NONE, animated = false)
        repeat(4) { draw(50f) }
        assertEquals(metrics.maxScrollDp(), list.offsetDp, 0.5f)
        assertFalse(glide.hasGoal)
    }

    /** A row that is 0 high is measured too. One whose item changed is not, also when it is no item of the RecyclerView. */
    @Test
    fun aGoalIsOverWithAnEmptyRowInViewThatIsMeasured() {
        for (flags in listOf(0, LIST_FLAG_INVERTED)) {
            rows(flags)
            scrollTo(20, animated = false)
            repeat(4) { draw { if (it == 21) 0f else 40f } }
            assertFalse("flags $flags", glide.hasGoal)
            metrics.shownRows = (0 until COUNT).filter { it != 21 }.toIntArray()
            assertTrue("no item", metrics.hasHeightsAt(list.offsetDp))
            metrics.measureAgain(21, 22)
            assertFalse("it waits for its height", metrics.hasHeightsAt(list.offsetDp))
            metrics.shownRows = null
            metrics.setConfig(0, 40f)
            list.offsetDp = 0f
        }
    }

    /** With fewer items than rows the last item in view is the last one. */
    @Test
    fun aGoalNearTheEndIsOverWhenEmptyRowsAreNoItems() {
        rows()
        metrics.recordMeasuredExtent(0, 0f, 0f)
        metrics.recordMeasuredExtent(1, 0f, 0f)
        metrics.shownRows = (2 until COUNT).toList().toIntArray()
        scrollTo(40, animated = false)
        repeat(4) { draw(40f) }
        assertFalse(glide.hasGoal)
        assertEquals(metrics.maxScrollDp(), list.offsetDp, 0.5f)
    }

    @Test
    fun anOffsetBeforeTheEndIsNoGoal() {
        rows()
        glide.start(400f, BakeListGlide.NONE, animated = false)
        assertEquals(400f, list.offsetDp, 0f)
        assertFalse(glide.hasGoal)
    }

    @Test
    fun aListWhoseRowsNeverStopGrowingAnimatesThreeTimesAndThenJumps() {
        rows()
        scrollTo(40, animated = true)
        var height = 50f
        repeat(10) {
            if (list.moves) list.arrive()
            draw(height)
            height += 10f
        }
        assertEquals(3, list.animations)
        assertTrue(list.jumps > 0)
    }

    @Test
    fun nothingHappensWhileTheListMoves() {
        rows()
        scrollTo(20, animated = true)
        glide.settle()
        assertEquals(1, list.animations)
        assertTrue(glide.hasGoal)
    }

    @Test
    fun theGoalGoesWithItsRowWhileTheListMoves() {
        rows()
        scrollTo(20, animated = true)
        val added = BakeListRows(1, intArrayOf(0, 0, 5), 0, 5)
        metrics.applyRows(added, COUNT + 5)
        glide.apply(added)
        list.arrive()
        repeat(4) { draw(40f) }
        assertEquals(1000f, list.offsetDp, 0.5f)
        assertFalse(glide.hasGoal)
    }

    @Test
    fun aJumpGoesWithItsRowBeforeTheRowsInViewAreMeasured() {
        rows()
        scrollTo(20, animated = false)
        val added = BakeListRows(1, intArrayOf(0, 0, 5), 0, 5)
        metrics.applyRows(added, COUNT + 5)
        glide.apply(added)
        assertEquals(1000f, list.offsetDp, 0f)
        assertEquals("a jump goes on by a jump", 0, list.animations)
        repeat(4) { draw(50f) }
        assertEquals(metrics.rowTopDp(25), list.offsetDp, 0.5f)
        assertFalse(glide.hasGoal)
    }

    /** `docs/design/list-place/goals.json`: what a scroll goes to when rows change before their heights are known. */
    @Test
    fun aScrollEndsWhereTheTableSays() {
        val table = JSONObject(File("../../../docs/design/list-place/goals.json").readText())
        assertEquals("SETUP", listOf(120, 40, COUNT), listOf("viewport", "estimate", "rows").map(table::getInt))
        fun JSONArray.ints() = IntArray(length()) { getInt(it) }
        val all = table.getJSONArray("cases")
        val wrong = (0 until all.length()).map { all.getJSONObject(it) }.mapNotNull { case ->
            metrics.setConfig(0, 40f)
            rows(if (case.getBoolean("inverted")) LIST_FLAG_INVERTED else 0)
            val goal = case.getInt("goal")
            if (goal < 0) {
                glide.start(metrics.onProgrammaticScroll(metrics.maxScrollDp()), BakeListGlide.NONE, animated = false)
            } else {
                scrollTo(goal, animated = false)
            }
            val count = case.getInt("count")
            val edits = case.getJSONArray("edits").ints()
            metrics.currentScrollOffsetDp = list.offsetDp
            if (edits.isNotEmpty()) {
                val (old, new) = case.getJSONArray("keep").ints()
                val change = BakeListRows(1, edits, old, new)
                list.offsetDp = metrics.applyRows(change, count)
                glide.apply(change)
            } else if (count != COUNT) {
                metrics.setConfig(count, 40f)
                glide.endOfBefore()
                list.offsetDp = metrics.currentScrollOffsetDp
            }
            repeat(6) { draw(table.getInt("height").toFloat()) }
            val row = case.getInt("row")
            val got = metrics.rowTopDp(row) - list.offsetDp
            val want = case.getInt("top").toFloat()
            val name = case.getString("name")
            if (glide.hasGoal) "$name: the scroll is not over"
            else if (kotlin.math.abs(got - want) < 0.5f) null else "$name: row $row is at $got, not $want"
        }
        assertEquals(emptyList<String>(), wrong)
        assertEquals(14, all.length())
    }

    @Test
    fun theGoalEndsWithItsRow() {
        for (animated in listOf(false, true)) {
            rows()
            scrollTo(20, animated)
            assertTrue(glide.hasGoal)
            glide.apply(BakeListRows(1, intArrayOf(20, 1, 0), 0, 0))
            assertFalse("animated $animated", glide.hasGoal)
            if (list.moves) list.arrive()
        }
    }

    @Test
    fun anEndThatIsNoLongerOneIsNoGoal() {
        rows()
        glide.start(metrics.maxScrollDp(), BakeListGlide.NONE, animated = false)
        assertTrue(glide.hasGoal)
        glide.apply(BakeListRows(1, intArrayOf(0, 0, 1), 0, 1))
        assertFalse(glide.hasGoal)
    }

    @Test
    fun aStoppedScrollMovesNothingLater() {
        rows()
        scrollTo(40, animated = false)
        glide.stop()
        val before = list.jumps
        draw(50f)
        assertEquals(before, list.jumps)
    }

    @Test
    fun aStickyListAtItsEndHasNoGoal() {
        rows(LIST_FLAG_STICKY_BOTTOM)
        scrollTo(40, animated = false)
        assertFalse(glide.hasGoal)
    }

    private companion object {
        const val COUNT = 41
    }
}
