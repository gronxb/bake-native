package com.bakenative

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeTapGestureTest {
    @Test
    fun aFingerThatStaysWithinTheSlopIsATap() {
        val tap = BakeTapGesture(slopPx = 21f)
        tap.down(100f, 500f)
        assertFalse(tap.move(110f, 515f))
        assertFalse(tap.move(121f, 479f))
        assertFalse(tap.dragged)
    }

    @Test
    fun aFingerThatTravelsPastTheSlopIsADragUntilTheNextDown() {
        val tap = BakeTapGesture(slopPx = 21f)
        tap.down(8f, 1890f)
        assertTrue(tap.move(8f, 1912f))
        // Back over the starting point: still a drag (the web does not turn it back into a tap).
        assertTrue(tap.move(8f, 1890f))
        assertTrue(tap.dragged)
        tap.down(8f, 1890f)
        assertFalse(tap.dragged)
    }

    @Test
    fun aSidewaysDragCountsToo() {
        val tap = BakeTapGesture(slopPx = 21f)
        tap.down(500f, 500f)
        assertTrue(tap.move(478f, 500f))
    }
}
