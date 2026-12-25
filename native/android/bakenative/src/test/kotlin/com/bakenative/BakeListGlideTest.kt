package com.bakenative

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListGlideTest {
    @Test
    fun aGoalFartherThanTwoViewportsStartsTwoViewportsBeforeIt() {
        assertNull("exactly two viewports", farScrollStart(100f, 500f, 200f))
        assertNull("exactly two viewports back", farScrollStart(500f, 100f, 200f))
        assertEquals(101f, farScrollStart(100f, 501f, 200f)!!, 0f)
        assertEquals(500f, farScrollStart(501f, 100f, 200f)!!, 0f)
        assertEquals("to the end", 51_400f, farScrollStart(0f, 51_800f, 200f)!!, 0f)
        assertEquals("back to the start", 400f, farScrollStart(51_800f, 0f, 200f)!!, 0f)
        assertNull("near the end already", farScrollStart(51_700f, 51_800f, 200f))
        assertNull("a list of one viewport and a half", farScrollStart(0f, 100f, 200f))
        assertNull(farScrollStart(300f, 300f, 200f))
        assertNull("a list with no height", farScrollStart(0f, 51_800f, 0f))
    }

    /**
     * A list that is where it is told to be at once. `moves` ends when the test says so. A distance of less than
     * half a [pixelDp] moves nothing.
     */
    private class FakeList(val metrics: BakeListMetrics) : BakeListMover {
        var pixelDp = 1f
        var onJump = {}
        override var offsetDp = 0f
        override var moves = false
        val steps = ArrayList<String>()

        override fun jumpTo(offsetDp: Float) {
            steps.add("jump ${offsetDp.toInt()}")
            this.offsetDp = offsetDp
            onJump()
        }

        override fun animateBy(distanceDp: Float) {
            if (abs(distanceDp) < pixelDp / 2) return
            steps.add("animate ${distanceDp.toInt()}")
            offsetDp += distanceDp
            moves = true
        }
    }

    private fun list(flags: Int = LIST_FLAG_DYNAMIC_HEIGHT): Pair<FakeList, BakeListGlide> {
        val metrics = BakeListMetrics()
        metrics.setFlags(flags)
        metrics.setViewportExtent(200f)
        metrics.setConfig(100, 50f)
        val list = FakeList(metrics)
        return list to BakeListGlide(metrics, list)
    }

    private fun BakeListGlide.over(list: FakeList) {
        list.moves = false
        finish()
    }

    @Test
    fun aNearGoalIsAnimatedTheWholeWay() {
        val (list, glide) = list()
        glide.start(400f, 8)
        glide.over(list)
        assertEquals(listOf("animate 400"), list.steps)
        assertFalse("nothing left", glide.hasGoal)
    }

    @Test
    fun aRowIsReachedAlsoWhenRowsBeforeItGetTheirHeightsOnTheWay() {
        val (list, glide) = list()
        glide.start(3000f, 60)
        assertEquals(listOf("jump 2600", "animate 400"), list.steps)
        for (row in 55 until 60) list.metrics.recordMeasuredExtent(row, 70f, 2600f)
        glide.over(list)
        glide.over(list)
        assertEquals(listOf("jump 2600", "animate 400", "animate 100"), list.steps)
        assertEquals(list.metrics.rowTopDp(60), list.offsetDp, 0.01f)
        assertFalse(glide.hasGoal)
    }

    @Test
    fun theEndIsReachedAlsoWhenItMoves() {
        val (list, glide) = list()
        glide.start(list.metrics.maxScrollDp(), BakeListGlide.NONE)
        list.metrics.recordMeasuredExtent(99, 90f, 4400f)
        glide.over(list)
        assertEquals(4840f, list.offsetDp, 0.01f)
    }

    @Test
    fun aRowThatMovesTakesTheGoalWithIt() {
        val (list, glide) = list()
        glide.start(3000f, 60)
        list.metrics.applyRows(BakeListRows(1, intArrayOf(10, 0, 2), 50, 52), 102)
        glide.apply(BakeListRows(1, intArrayOf(10, 0, 2), 50, 52))
        glide.over(list)
        assertEquals(list.metrics.rowTopDp(62), list.offsetDp, 0.01f)
    }

    @Test
    fun aGoalThatGoesAwayLeavesTheListWhereItIs() {
        val (list, glide) = list()
        glide.start(3000f, 60)
        glide.apply(BakeListRows(1, intArrayOf(60, 1, 0), 50, 50))
        assertFalse(glide.hasGoal)
        glide.over(list)
        assertEquals(listOf("jump 2600", "animate 400"), list.steps)
    }

    @Test
    fun rowsThatNeverStopChangingEndWithAJump() {
        val (list, glide) = list()
        glide.start(400f, 8)
        var height = 50f
        repeat(10) {
            height += 10f
            list.metrics.recordMeasuredExtent(0, height, 0f)
            glide.over(list)
        }
        assertEquals(listOf("animate 400", "animate 10", "animate 10", "jump 430"), list.steps)
        assertFalse(glide.hasGoal)
    }

    @Test
    fun aListThatStaysAtItsEndGoesThereByItself() {
        val (list, glide) = list(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM)
        glide.start(list.metrics.onProgrammaticScroll(4800f), BakeListGlide.NONE)
        assertTrue(list.metrics.isPinnedToBottom)
        assertFalse("only one of the two moves it at the end", glide.hasGoal)
        assertEquals(listOf("jump 4400", "animate 400"), list.steps)
    }

    @Test
    fun aRestOfLessThanHalfAPixelEndsTheScroll() {
        // Above HEIGHT_EPSILON_DP that needs a density below 1: 0.6 dp are 0.45 px at 0.75.
        val (list, glide) = list()
        list.pixelDp = 1 / 0.75f
        glide.start(400f, 8)
        list.offsetDp = 399.4f
        glide.over(list)
        assertEquals(listOf("animate 400"), list.steps)
        assertFalse(glide.hasGoal)
    }

    @Test
    fun aJumpThatLandsOnTheGoalEndsTheScroll() {
        val (list, glide) = list()
        // The rows before the goal turn out 400 lower, as much as the jump left over.
        list.onJump = { for (row in 0 until 40) list.metrics.recordMeasuredExtent(row, 40f, 2600f) }
        glide.start(3000f, 60)
        assertEquals(listOf("jump 2600"), list.steps)
        assertFalse("nothing moves, so nothing would end it later", glide.hasGoal)
    }

    @Test
    fun aStoppedScrollDoesNotGoOn() {
        val (list, glide) = list()
        glide.start(3000f, 60)
        glide.stop()
        list.offsetDp = 2700f
        glide.over(list)
        assertEquals(listOf("jump 2600", "animate 400"), list.steps)
    }
}
