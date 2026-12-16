package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.view.MotionEvent
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeBottomBandTest {
    @Test
    fun aSheetOnThePagesBottomEdgeIsCarriedToTheScreensBottomEdge() {
        // A 1080 x 2400 screen, the page above a 64 px navigation bar, a full-width sheet.
        assertArrayEquals(intArrayOf(0, 2336, 1080, 2400), bottomBandBelow(0, 1080, 2336, 2400, 0, 1080, 2336))
        // A sheet narrower than the page (landscape): only under the sheet.
        assertArrayEquals(intArrayOf(300, 2336, 780, 2400), bottomBandBelow(0, 1080, 2336, 2400, 300, 780, 2335))
    }

    @Test
    fun aBoxAboveThePagesBottomEdgeIsNotCarried() {
        // A centered dialog.
        assertNull(bottomBandBelow(0, 1080, 2336, 2400, 100, 980, 1600))
    }

    @Test
    fun aPageThatRunsToTheScreensBottomEdgeHasNoBand() {
        assertNull(bottomBandBelow(0, 1080, 2400, 2400, 0, 1080, 2400))
    }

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
    fun theBandUnderASheetIsTheSheetsAndTheRestOfTheBandsCloseItOnATapOnly() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val outer = BakeDecorOuterScrimView(activity)
        outer.layout(0, 0, 400, 960)
        var taps = 0
        // The page is 160..900; a sheet 100..300 wide sits on its bottom edge.
        outer.update(Color.argb(128, 0, 0, 0), 0, 160, 400, 900, intArrayOf(100, 900, 300, 960), Color.WHITE) { taps++ }
        assertEquals(Color.WHITE, outer.sheetBandArgb)

        // Under the sheet: not the scrim's.
        assertFalse(touch(outer, 200f, 930f))
        assertEquals(0, taps)
        // Beside the sheet, in the band: a tap closes.
        assertTrue(touch(outer, 40f, 930f))
        assertEquals(1, taps)
        // A drag on the header band (a scroll attempt) does not.
        assertTrue(touch(outer, 40f, 140f, 20f))
        assertEquals(1, taps)

        // No sheet: the band is the scrim's again.
        outer.update(Color.argb(128, 0, 0, 0), 0, 160, 400, 900) { taps++ }
        assertTrue(touch(outer, 200f, 930f))
        assertEquals(2, taps)
    }
}
