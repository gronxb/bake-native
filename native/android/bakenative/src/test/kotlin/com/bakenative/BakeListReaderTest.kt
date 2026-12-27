package com.bakenative

import android.view.InputDevice
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeListReaderTest {
    private fun event(action: Int, axis: Int? = null): MotionEvent {
        val pointer = MotionEvent.PointerProperties().apply { id = 0 }
        val at = MotionEvent.PointerCoords().apply { if (axis != null) setAxisValue(axis, 1f) }
        return MotionEvent.obtain(0, 0, action, 1, arrayOf(pointer), arrayOf(at), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0)
    }

    @Test
    fun aWheelMovesOnlyAListOfItsDirection() {
        fun moves(axis: Int?) = listOf(false, true).map { BakeListReader.turnsWheel(event(MotionEvent.ACTION_SCROLL, axis), it) }
        assertEquals("vertical", listOf(true, false), moves(MotionEvent.AXIS_VSCROLL))
        assertEquals("horizontal", listOf(false, true), moves(MotionEvent.AXIS_HSCROLL))
        assertEquals("a rotary input", listOf(true, true), moves(MotionEvent.AXIS_SCROLL))
        assertEquals("no turn", listOf(false, false), moves(null))
        assertEquals(false, BakeListReader.turnsWheel(event(MotionEvent.ACTION_HOVER_MOVE, MotionEvent.AXIS_VSCROLL), false))
    }

    @Test
    fun onlyTheLastFingerLifts() {
        val all = listOf(
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_POINTER_UP,
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL,
        )
        val lifts = all.filter { BakeListReader.liftsLastFinger(event(it)) }
        assertEquals(listOf(MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL), lifts)
    }

    @Test
    fun aClickOfAScreenReaderIsNoScroll() {
        assertEquals(true, BakeListReader.scrolls(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD))
        assertEquals(true, BakeListReader.scrolls(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD))
        assertEquals(false, BakeListReader.scrolls(AccessibilityNodeInfo.ACTION_CLICK))
    }
}
