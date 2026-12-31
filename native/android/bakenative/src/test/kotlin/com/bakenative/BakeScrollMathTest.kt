package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeScrollMathTest {

    @Test
    fun roundsOnlyTheFinalPixelAndTreatsTheShortLastPageAsAStop() {
        assertEquals(503, BakeScrollMath.snapTarget(500, 900, 100.5f))
        assertEquals(600, BakeScrollMath.snapTarget(674, 750, 300f))
        assertEquals(750, BakeScrollMath.snapTarget(675, 750, 300f))
        assertEquals(0, BakeScrollMath.snapTarget(-20, 750, 300f))
        assertEquals(750, BakeScrollMath.snapTarget(900, 750, 300f))
    }

    @Test
    fun touchActionAllowedAxesMapsMasks() {
        assertEquals(3, BakeScrollMath.touchActionAllowedAxes(0))
        assertEquals(0, BakeScrollMath.touchActionAllowedAxes(HANDLER_TOUCH_ACTION_NONE))
        assertEquals(0, BakeScrollMath.touchActionAllowedAxes(HANDLER_TOUCH_ACTION_NONE or HANDLER_TOUCH_ACTION_PAN_X))
        assertEquals(1, BakeScrollMath.touchActionAllowedAxes(HANDLER_TOUCH_ACTION_PAN_X))
        assertEquals(2, BakeScrollMath.touchActionAllowedAxes(HANDLER_TOUCH_ACTION_PAN_Y))
        assertEquals(3, BakeScrollMath.touchActionAllowedAxes(HANDLER_TOUCH_ACTION_PAN_X or HANDLER_TOUCH_ACTION_PAN_Y))
    }

    @Test
    fun theLargerPartOfADragSetsItsAxisOnceItLeftTheSlop() {
        assertEquals(BakeDragAxis.NONE, BakeScrollMath.dragAxis(8f, 8f, touchSlop = 8))
        assertEquals(BakeDragAxis.HORIZONTAL, BakeScrollMath.dragAxis(9f, 8f, touchSlop = 8))
        assertEquals(BakeDragAxis.VERTICAL, BakeScrollMath.dragAxis(8f, 9f, touchSlop = 8))
        assertEquals("toward the start", -1, BakeScrollMath.scrollDirection(10f))
        assertEquals("toward the end", 1, BakeScrollMath.scrollDirection(-10f))
    }

    @Test
    fun theSearchForAScrollerGoesOutwardAndStopsBeforeItsOwner() {
        // Each name is inside the one before it.
        val names = listOf("page", "outer", "row", "inner", "text")
        val asked = mutableListOf<String>()
        fun search(from: String?, owner: String, can: Set<String>): Boolean {
            asked.clear()
            return BakeScrollMath.anyOnTheWayOut(from, owner, { names.getOrNull(names.indexOf(it) - 1) }) {
                asked += it
                it in can
            }
        }
        assertTrue(search("text", "page", setOf("inner", "outer")))
        assertEquals("the innermost one that can answers", listOf("text", "inner"), asked)
        assertTrue(search("text", "page", setOf("outer")))
        assertFalse("the owner does not count", search("text", "page", setOf("page")))
        assertEquals(listOf("text", "inner", "row", "outer"), asked)
        assertFalse("what is around the owner does not count", search("text", "row", setOf("outer")))
        assertFalse("the finger is on the owner itself", search("page", "page", setOf("page")))
        assertFalse("nothing is under the finger", search(null, "page", names.toSet()))
    }

    @Test
    fun decideDragAxisRespectsSlopAndAvailableDirections() {
        assertEquals(BakeDragAxis.NONE, BakeScrollMath.decideDragAxis(5f, 5f, touchSlop = 8, canScrollH = true, canScrollV = true))
        assertEquals(BakeDragAxis.HORIZONTAL, BakeScrollMath.decideDragAxis(20f, 10f, touchSlop = 8, canScrollH = true, canScrollV = true))
        assertEquals(BakeDragAxis.VERTICAL, BakeScrollMath.decideDragAxis(10f, 20f, touchSlop = 8, canScrollH = true, canScrollV = true))
        assertEquals(BakeDragAxis.HORIZONTAL, BakeScrollMath.decideDragAxis(10f, 30f, touchSlop = 8, canScrollH = true, canScrollV = false))
        assertEquals(BakeDragAxis.VERTICAL, BakeScrollMath.decideDragAxis(30f, 10f, touchSlop = 8, canScrollH = false, canScrollV = true))
        assertEquals(BakeDragAxis.NONE, BakeScrollMath.decideDragAxis(30f, 30f, touchSlop = 8, canScrollH = false, canScrollV = false))
    }

    @Test
    fun revealDeltaIsTheSmallestScrollThatShowsTheRange() {
        assertEquals("inside", 0, BakeScrollMath.revealDelta(10, 50, 0, 100))
        assertEquals("below", 30, BakeScrollMath.revealDelta(90, 130, 0, 100))
        assertEquals("above", -20, BakeScrollMath.revealDelta(80, 120, 100, 200))
        assertEquals("larger than the box, below it: its start", 150, BakeScrollMath.revealDelta(150, 400, 0, 100))
        assertEquals("larger than the box, above it: its end", -150, BakeScrollMath.revealDelta(-300, -50, 0, 100))
        assertEquals("the box shows nothing else", 0, BakeScrollMath.revealDelta(-10, 200, 0, 100))
    }

    /** The same cases as in the core's `keyboard.rs`: the box is 100..480 with a gap of 12. */
    @Test
    fun aRangeThatFitsScrollsAsInTheCore() {
        for ((start, end, delta) in listOf(
            Triple(150, 200, 0), Triple(100, 468, 0), Triple(450, 500, 32), Triple(600, 650, 182), Triple(50, 90, -50),
        )) assertEquals("$start..$end", delta, BakeScrollMath.revealDelta(start, end, 100, 468))
    }

    @Test
    fun clampScrollOffsetAndFlingVelocity() {
        assertEquals(0, BakeScrollMath.clampScrollOffset(-50, 300))
        assertEquals(120, BakeScrollMath.clampScrollOffset(120, 300))
        assertEquals(300, BakeScrollMath.clampScrollOffset(500, 300))
        assertEquals(0, BakeScrollMath.clampScrollOffset(50, -10))

        assertEquals(-500 to 0, BakeScrollMath.computeFlingVelocity(dragHorizontal = true, vx = 500f, vy = 800f, minFlingVelocity = 100))
        assertEquals(0 to 0, BakeScrollMath.computeFlingVelocity(dragHorizontal = true, vx = 50f, vy = 800f, minFlingVelocity = 100))
        assertEquals(0 to 400, BakeScrollMath.computeFlingVelocity(dragHorizontal = false, vx = 800f, vy = -400f, minFlingVelocity = 100))
    }

    @Test
    fun onlyAFlingAwayFromTheNewEndKeepsItsSpeed() {
        assertEquals("to the start", -900, BakeScrollMath.velocityFromNewEnd(offset = 2500, target = 1800, speed = 900.4f))
        assertEquals("to the end", 0, BakeScrollMath.velocityFromNewEnd(offset = 2500, target = 2700, speed = 900f))
        assertEquals("not on this axis", 0, BakeScrollMath.velocityFromNewEnd(offset = 0, target = 0, speed = 900f))
    }
}
