package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeActivePressTest {
    @Test
    fun primaryDownAndReleaseOnlyWithoutAHandler() {
        val calls = mutableListOf<Triple<Float, Float, Boolean>>()
        val press = BakeActivePress(8) { x, y, down -> calls.add(Triple(x, y, down)) }
        assertTrue(press.down(5, 24f, 40f, 12f, 20f))
        press.move(30f, 46f)
        press.up(6)
        assertEquals(listOf(Triple(12f, 20f, true)), calls)
        press.up(5)
        press.clear()
        assertEquals(listOf(Triple(12f, 20f, true), Triple(0f, 0f, false)), calls)
    }

    @Test
    fun aDragOrCancelClearsOnceAndAnUnmatchedDownDoesNotKeepInput() {
        val sequence = mutableListOf<Boolean>()
        val press = BakeActivePress(8) { x, _, down ->
            sequence.add(down)
            x >= 0f
        }
        press.down(1, 10f, 10f, 5f, 5f)
        press.move(10f, 19f)
        press.move(10f, 10f)
        press.up(1)
        assertEquals(listOf(true, false), sequence)
        press.down(2, 10f, 10f, 5f, 5f)
        press.clear()
        press.clear()
        assertFalse(press.down(3, 10f, 10f, -5f, 5f))
        press.up(3)
        assertEquals(listOf(true, false, true, false, true), sequence)
    }
}
