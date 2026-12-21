package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeActivePressTest {
    @Test
    fun onlyTheOriginalPointerCanFinishATapAndFinalMotionCanCancelIt() {
        val calls = mutableListOf<Triple<Float, Float, BakePressSurface?>>()
        val press = BakeActivePress(8, {}) { x, y, surface -> calls.add(Triple(x, y, surface)) }
        press.down(1, 20f, 20f, 10f, 10f, BakePressSurface.MODAL)
        press.release(2, 80f, 80f, 40f, 40f)
        press.release(1, 22f, 24f, 11f, 12f)
        press.release(1, 22f, 24f, 11f, 12f)
        press.down(3, 20f, 20f, 10f, 10f)
        press.release(3, 29f, 20f, 14.5f, 10f)
        assertEquals(
            listOf(
                Triple(10f, 10f, BakePressSurface.MODAL),
                Triple(11f, 12f, BakePressSurface.RELEASE),
                Triple(10f, 10f, BakePressSurface.PAGE),
                Triple(0f, 0f, null),
            ),
            calls,
        )
    }

    @Test
    fun primaryDownAndReleaseOnlyWithoutAHandler() {
        val calls = mutableListOf<Triple<Float, Float, Boolean>>()
        var commits = 0
        val press = BakeActivePress(8, { commits++ }) { x, y, surface -> calls.add(Triple(x, y, surface != null)) }
        assertTrue(press.down(5, 24f, 40f, 12f, 20f))
        press.flushDown()
        assertEquals(1, commits)
        press.move(30f, 46f)
        press.up(6)
        assertEquals(listOf(Triple(12f, 20f, true)), calls)
        press.up(5)
        press.clear()
        assertEquals(2, commits)
        assertEquals(listOf(Triple(12f, 20f, true), Triple(0f, 0f, false)), calls)
    }

    @Test
    fun aDragOrCancelClearsOnceAndAnUnmatchedDownDoesNotKeepInput() {
        val sequence = mutableListOf<Boolean>()
        val press = BakeActivePress(8, {}) { x, _, surface ->
            sequence.add(surface != null)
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
        assertEquals(listOf(true, false, true, false, true, false), sequence)
    }

    @Test
    fun aListenerCanMakeThePressRelevantBeforeRelease() {
        var armed = false
        var commits = 0
        val press = BakeActivePress(8, { commits++ }) { _, _, _ -> armed }
        assertFalse(press.down(1, 10f, 10f, 5f, 5f))
        press.flushDown()
        assertEquals(0, commits)
        armed = true
        press.up(1)
        assertEquals(1, commits)
    }

    @Test
    fun shrinkingAButtonCannotChangeTheOriginalDownTarget() {
        var width = 144f
        var active = false
        val press = BakeActivePress(8, { width = if (active) 48f else 144f }) { _, _, surface ->
            active = surface != null
            true
        }
        val x = 100f
        assertTrue(press.down(0, x, 8f, x, 8f))
        assertTrue(x < width) // Native dispatch picks the button.
        press.flushDown()
        assertEquals(48f, width) // The pointerdown listener sees the new size.
        press.flushDown()
        press.clear()
        assertEquals(144f, width)
    }
}
