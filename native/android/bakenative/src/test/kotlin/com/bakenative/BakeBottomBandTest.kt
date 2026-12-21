package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.view.MotionEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeBottomBandTest {
    private fun touch(view: BakeDecorOuterScrimView, x: Float, y0: Float, y1: Float = y0): Boolean {
        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, x, y0, 0)
        val move = MotionEvent.obtain(0L, 8L, MotionEvent.ACTION_MOVE, x, y1, 0)
        val up = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_UP, x, y1, 0)
        try {
            val took = view.onTouchEvent(down)
            view.onTouchEvent(move)
            view.onTouchEvent(up)
            return took
        } finally {
            down.recycle()
            move.recycle()
            up.recycle()
        }
    }

    @Test
    fun outerBandForwardsTapsButNotDragsOrPageTouches() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val outer = BakeDecorOuterScrimView(activity)
        outer.layout(0, 0, 400, 960)
        var taps = 0
        outer.update(Color.argb(128, 0, 0, 0), 0, 160, 400, 900) { taps++ }
        assertFalse(touch(outer, 200f, 890f))
        assertEquals(0, taps)
        assertTrue(touch(outer, 40f, 930f))
        assertEquals(1, taps)
        // A drag on the header band (a scroll attempt) does not.
        assertTrue(touch(outer, 40f, 140f, 20f))
        assertEquals(1, taps)
        assertTrue(touch(outer, 200f, 930f))
        assertEquals(2, taps)
    }
}
