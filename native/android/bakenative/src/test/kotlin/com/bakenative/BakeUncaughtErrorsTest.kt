package com.bakenative

import com.bakenative.BakeUncaughtErrors.Companion.isUncaught
import com.bakenative.BakeUncaughtErrors.Companion.linesIn
import com.bakenative.BakeUncaughtErrors.Companion.place
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeUncaughtErrorsTest {
    @Test
    fun onlyAnErrorThatNoCodeCaughtCounts() {
        assertTrue(isUncaught(2, "Uncaught Error: x"))
        assertTrue(isUncaught(2, "Uncaught (in promise) Error: x"))
        assertFalse(isUncaught(1, "Uncaught Error: x"))
        assertFalse(isUncaught(2, "Error: x"))
        assertFalse(isUncaught(2, "The text Uncaught Error: x"))
    }

    @Test
    fun theFirstErrorStaysAndTheOthersAreCounted() {
        val errors = BakeUncaughtErrors()
        assertEquals("Uncaught Error: a", errors.add("Uncaught Error: a"))
        assertEquals("Uncaught Error: a\n(+1 more)", errors.add("Uncaught Error: b"))
        assertEquals("Uncaught Error: a\n(+2 more)", errors.add("Uncaught Error: c"))
    }

    @Test
    fun aLongErrorIsCut() {
        val errors = BakeUncaughtErrors()
        assertEquals(4000, errors.add("Uncaught " + "x".repeat(100_000)).length)
        assertEquals("(+1 more)", errors.add("Uncaught y").takeLast(9))
    }

    @Test
    fun thePanelStaysInsideTheRootAndBelowWhatCoversItsTop() {
        assertEquals(BakeUncaughtErrors.Place(8, 8, 384, 400), place(400, 800, 0, 0, 0, 8))
        assertEquals(BakeUncaughtErrors.Place(28, 48, 334, 400), place(400, 800, 20, 48, 30, 8))
        // Half of this root would end below it.
        assertEquals(BakeUncaughtErrors.Place(8, 60, 84, 40), place(100, 100, 0, 60, 0, 8))
        assertEquals(BakeUncaughtErrors.Place(8, 8, 0, 0), place(0, 0, 0, 0, 0, 8))
        assertEquals(0, place(100, 50, 0, 60, 0, 8).maxHeight)
    }

    @Test
    fun theTextHasOneLineAtLeastAndFourteenAtMost() {
        assertEquals(1, linesIn(0, 8, 14))
        assertEquals(1, linesIn(43, 8, 14))
        assertEquals(2, linesIn(44, 8, 14))
        assertEquals(14, linesIn(2000, 8, 14))
        assertEquals(14, linesIn(2000, 8, 0))
    }
}
