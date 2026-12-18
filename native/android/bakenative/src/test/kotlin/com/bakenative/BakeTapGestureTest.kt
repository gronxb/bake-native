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

    @Test
    fun pointerTapTrackerAcceptsSingleFingerTapWithinSlop() {
        val tracker = PointerTapTracker(slopPx = 20f)
        tracker.onDown(pointerId = 0, rawX = 100f, rawY = 200f)
        tracker.onMove(pointerId = 0, rawX = 110f, rawY = 215f)
        assertTrue(tracker.onUp(pointerId = 0, rawX = 115f, rawY = 210f))
        // A duplicate up without a new down must not re-fire.
        assertFalse(tracker.onUp(pointerId = 0, rawX = 115f, rawY = 210f))
    }

    @Test
    fun pointerTapTrackerRejectsDragCancelMultiTouchAndStrayUp() {
        val tracker = PointerTapTracker(slopPx = 20f)

        // Stray up with no down
        assertFalse(tracker.onUp(pointerId = 0, rawX = 100f, rawY = 100f))

        // Drag past slop then back to start
        tracker.onDown(pointerId = 0, rawX = 100f, rawY = 100f)
        tracker.onMove(pointerId = 0, rawX = 130f, rawY = 100f)
        tracker.onMove(pointerId = 0, rawX = 100f, rawY = 100f)
        assertFalse(tracker.onUp(pointerId = 0, rawX = 100f, rawY = 100f))

        // Up directly past slop with no intermediate move
        tracker.onDown(pointerId = 0, rawX = 100f, rawY = 100f)
        assertFalse(tracker.onUp(pointerId = 0, rawX = 100f, rawY = 125f))

        // Cancelled gesture
        tracker.onDown(pointerId = 0, rawX = 100f, rawY = 100f)
        tracker.onCancel()
        assertFalse(tracker.onUp(pointerId = 0, rawX = 100f, rawY = 100f))

        // Second finger joins
        tracker.onDown(pointerId = 0, rawX = 100f, rawY = 100f)
        tracker.onSecondaryPointerDown()
        assertFalse(tracker.onUp(pointerId = 0, rawX = 100f, rawY = 100f))

        // Mismatched pointerId on up
        tracker.onDown(pointerId = 2, rawX = 100f, rawY = 100f)
        assertFalse(tracker.onUp(pointerId = 3, rawX = 100f, rawY = 100f))
    }

    @Test
    fun isPointInBoundsChecksHalfOpenBox() {
        assertTrue(isPointInBounds(0f, 0f, 100, 50))
        assertTrue(isPointInBounds(99.9f, 49.9f, 100, 50))
        assertFalse(isPointInBounds(-0.1f, 10f, 100, 50))
        assertFalse(isPointInBounds(10f, -0.1f, 100, 50))
        assertFalse(isPointInBounds(100f, 10f, 100, 50))
        assertFalse(isPointInBounds(10f, 50f, 100, 50))
        assertFalse(isPointInBounds(0f, 0f, 0, 50))
    }
}
