package com.bakenative

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeRootPlacementTest {
    private val placement = BakeRootPlacement()

    /** A frame that is drawn where the layout read the place. */
    private fun draws(y: Int) = assertFalse(placement.readsBeforeDraw(placeOf(0, y)))

    private fun reads(y: Int, height: Int = 400, windowHeight: Int = 1400, newBars: Boolean = false) =
        placement.readsAtOnce(placeOf(0, y), 800, height, 800, windowHeight, newBars)

    @Test
    fun aPlaceKeepsBothNumbersWithTheirSigns() {
        for (x in listOf(-70_000, -1, 0, 1, 70_000)) for (y in listOf(-70_000, -1, 0, 1, 70_000)) {
            assertEquals(x to y, placeOf(x, y).let { xOf(it) to yOf(it) })
        }
    }

    @Test
    fun theFirstPlaceANewSizeANewWindowSizeAndNewBarsAreReadAtOnce() {
        assertTrue("first place", reads(0))
        assertFalse("nothing changed", reads(0))
        assertFalse("only the place changed", reads(20))
        assertTrue("new size", reads(20, height = 300))
        assertTrue("new size of the window", reads(20, height = 300, windowHeight = 1300))
        assertTrue("new bars", reads(20, height = 300, windowHeight = 1300, newBars = true))
    }

    @Test
    fun aRootWithoutAFirstPlaceDoesNotMove() = assertFalse(placement.startsToMove(placeOf(0, 20)))

    @Test
    fun aMovementStartsOnceAndEndsAtTheSamePlaceInTwoFramesInARow() {
        reads(0)
        draws(0)
        assertFalse(placement.startsToMove(placeOf(0, 0)))
        assertTrue(placement.startsToMove(placeOf(0, 20)))
        assertFalse("already moves", placement.startsToMove(placeOf(0, 40)))
        assertFalse(placement.comesToRest(placeOf(0, 40)))
        assertFalse("still moves", placement.comesToRest(placeOf(0, 60)))
        assertFalse("not at rest", placement.restsAt(placeOf(0, 60)))
        assertTrue(placement.comesToRest(placeOf(0, 60)))
        assertTrue("at rest", placement.restsAt(placeOf(0, 60)))
        assertFalse(placement.startsToMove(placeOf(0, 60)))
        // The next movement needs two frames of its own.
        assertTrue(placement.startsToMove(placeOf(0, 80)))
        assertFalse(placement.comesToRest(placeOf(0, 60)))
    }

    @Test
    fun aNewSizeDoesNotEndAMovement() {
        reads(0)
        draws(0)
        placement.startsToMove(placeOf(0, 20))
        assertTrue(reads(40, height = 300))
        assertTrue(placement.moves)
    }

    @Test
    fun aPlaceReadForAFrameIsCheckedOnceBeforeThatFrameIsDrawn() {
        reads(0)
        assertFalse("not a movement yet", placement.startsToMove(placeOf(0, 800)))
        assertTrue("moved after the layout", placement.readsBeforeDraw(placeOf(0, 800)))
        assertTrue(placement.restsAt(placeOf(0, 800)))
        assertFalse("the next frame", placement.readsBeforeDraw(placeOf(0, 760)))
        assertTrue("now it moves", placement.startsToMove(placeOf(0, 760)))
        // A new size during the movement is read before the draw as well, and the movement goes on.
        assertFalse(reads(0, height = 300))
        assertTrue(placement.readsBeforeDraw(placeOf(0, 720)))
        assertTrue(placement.moves)
    }

    @Test
    fun aRootThatWasMovedAfterALayoutIsReadOnlyBeforeTheDrawFromThenOn() {
        assertTrue(reads(0))
        assertTrue(placement.readsBeforeDraw(placeOf(0, 800)))
        assertFalse("not in the layout", reads(0, height = 300))
        assertTrue(placement.readsBeforeDraw(placeOf(0, 800)))
        assertFalse(reads(0, height = 200))
        assertTrue("also where the layout put it", placement.readsBeforeDraw(placeOf(0, 0)))
        assertFalse("nothing new", placement.readsBeforeDraw(placeOf(0, 0)))
        placement.leaves()
        assertTrue("another host, perhaps", reads(0, height = 300))
    }

    @Test
    fun aRootThatLeavesTheWindowComesBackToAnUnknownPlace() {
        reads(0)
        draws(0)
        placement.startsToMove(placeOf(0, 20))
        placement.comesToRest(placeOf(0, 20))
        placement.leaves()
        assertFalse(placement.moves)
        assertFalse("shown before, so it waits for its rest", reads(20))
        assertFalse(placement.restsAt(placeOf(0, 20)))
        assertTrue("also at the same place", placement.startsToMove(placeOf(0, 20)))
        assertFalse("two frames of its own", placement.comesToRest(placeOf(0, 20)))
        assertTrue(placement.comesToRest(placeOf(0, 20)))
    }

    @Test
    fun aRootThatLeavesBeforeItIsDrawnStartsAgain() {
        placement.leaves()
        assertFalse("never had a place", placement.startsToMove(placeOf(0, 20)))
        reads(0)
        placement.leaves()
        assertFalse(placement.startsToMove(placeOf(0, 20)))
        assertTrue("first place", reads(20))
    }

    /** In a window of 1080 x 2400 px with a status bar of 63 px and a navigation bar of 126 px. */
    private fun atRest(top: Int, height: Int, held: IntArray): List<Int> = safeAreaAtRestPx(
        coveredPx = barsOverRootPx(BARS, BARS, 0, top, 1080, height, 1080, 2400), heldPx = held,
        left = 0, top = top, width = 1080, height = height, windowWidth = 1080, windowHeight = 2400,
    ).toList()

    @Test
    fun aRestingRootTakesABarOnlyAtTheWindowsEdgeAndGivesItBackWhenItNoLongerTouchesIt() {
        val none = IntArray(4)
        assertEquals("fills the window", listOf(63, 0, 126, 0), atRest(0, 2400, none))
        assertEquals("first card at the top", listOf(63, 0, 0, 0), atRest(0, 500, none))
        assertEquals("half under the bar, scrolled there", listOf(0, 0, 0, 0), atRest(-485, 500, none))
        assertEquals("half under the bar, held", listOf(63, 0, 0, 0), atRest(-200, 500, intArrayOf(63, 0, 0, 0)))
        assertEquals("pushed down", listOf(0, 0, 0, 0), atRest(315, 500, intArrayOf(63, 0, 0, 0)))
        assertEquals("above the window", listOf(0, 0, 0, 0), atRest(-900, 500, intArrayOf(63, 0, 0, 0)))
        // A Material sheet at full height rests right below the status bar, and ends below the window.
        assertEquals("bottom sheet", listOf(0, 0, 126, 0), atRest(63, 2400, BARS))
        assertEquals("bottom sheet that was hidden", listOf(0, 0, 126, 0), atRest(63, 2400, none))
        assertEquals("page in a scroll view, taller than the window", listOf(0, 0, 0, 0), atRest(900, 2800, none))
        assertEquals("card half under the lower bar, scrolled there", listOf(0, 0, 0, 0), atRest(2000, 500, none))
    }

    @Test
    fun theSidesOfALandscapeWindowFollowTheSameRule() {
        val bars = intArrayOf(0, 126, 0, 80)
        fun rest(left: Int, held: IntArray) = safeAreaAtRestPx(
            barsOverRootPx(bars, bars, left, 0, 2400, 1080, 2400, 1080), held, left, 0, 2400, 1080, 2400, 1080,
        )
        assertArrayEquals("slid in from the side", bars, rest(0, IntArray(4)))
        assertArrayEquals("stopped on the way", IntArray(4), rest(40, IntArray(4)))
        assertArrayEquals("outside", IntArray(4), rest(2400, bars))
    }

    private companion object {
        val BARS = intArrayOf(63, 0, 126, 0)
    }
}
