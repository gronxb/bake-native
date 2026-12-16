package com.bakenative

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakePointerMovesTest {
    @Test
    fun aFingerHeldStillFiresNoPointermove() {
        // `adb input swipe x y x y 900`: a press, ACTION_MOVEs at the same point, a release.
        val moves = BakePointerMoves()
        moves.down(0, 120f, 300f)
        assertFalse(moves.moved(0, 120f, 300f))
        assertFalse(moves.moved(0, 120f, 300f))
        // It moves: a pointermove, then none until it moves again.
        assertTrue(moves.moved(0, 120.5f, 300f))
        assertFalse(moves.moved(0, 120.5f, 300f))
        assertTrue(moves.moved(0, 120.5f, 299f))
    }

    @Test
    fun eachPointerKeepsItsOwnPosition() {
        val moves = BakePointerMoves()
        moves.down(0, 10f, 10f)
        moves.down(1, 50f, 50f)
        // One ACTION_MOVE carries both fingers; only the one that moved is a pointermove.
        assertFalse(moves.moved(0, 10f, 10f))
        assertTrue(moves.moved(1, 51f, 50f))
    }

    @Test
    fun aNewPressStartsFresh() {
        val moves = BakePointerMoves()
        moves.down(0, 10f, 10f)
        moves.ended(0)
        // A move with no press seen (the press went to another view) is heard.
        assertTrue(moves.moved(0, 10f, 10f))
        moves.down(0, 30f, 30f)
        assertFalse(moves.moved(0, 30f, 30f))
    }
}
