package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.view.MotionEvent
import android.view.ViewGroup
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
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

    @Test
    fun embeddedCardFixedScrimDoesNotAttachDecorOuterScrimWhereasFullScreenRootUnderTopBarDoes() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 400, 960)
        val host = FrameLayout(activity)
        activity.setContentView(host)
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        content.layout(0, 120, 400, 960)
        host.layout(0, 0, 400, 840)

        val fixedConstraint = BakeStickyConstraint(16, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f)

        // 1. Offset, smaller embedded card inside the host Activity must NEVER mount a decor outer scrim.
        val card = run {
            BakeNativeRootView.skipNativeInitForTest = true
            try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        }
        host.addView(card)
        card.layout(24, 100, 324, 340)
        card.pageScrollView.layout(0, 0, 300, 240)
        val cardScrim = BakeView(activity).apply {
            background = ColorDrawable(Color.argb(128, 0, 0, 0))
        }
        card.pageScrollView.addView(cardScrim)
        cardScrim.layout(0, 0, 300, 240)
        BakeStickyHelper.setSticky(cardScrim, fixedConstraint)

        card.syncDecorOuterScrim()
        assertNull("embedded card must NOT paint an outer decor scrim over native views", card.decorOuterScrimView)

        // 2. Full-screen root filling android.R.id.content below a 120px top bar DOES dim the top bar.
        host.removeView(card)
        val fullRoot = run {
            BakeNativeRootView.skipNativeInitForTest = true
            try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        }
        host.addView(fullRoot)
        fullRoot.layout(0, 0, 400, 840)
        fullRoot.pageScrollView.layout(0, 0, 400, 840)
        val fullScrim = BakeView(activity).apply {
            background = ColorDrawable(Color.argb(128, 0, 0, 0))
        }
        fullRoot.pageScrollView.addView(fullScrim)
        fullScrim.layout(0, 0, 400, 840)
        BakeStickyHelper.setSticky(fullScrim, fixedConstraint)

        fullRoot.syncDecorOuterScrim()
        val outer = fullRoot.decorOuterScrimView
        assertNotNull("full-screen root under top bar must still dim outer chrome band", outer)
        assertEquals(0, outer!!.cutoutRect.left)
        assertEquals(120, outer.cutoutRect.top)
        assertEquals(400, outer.cutoutRect.right)
        assertEquals(960, outer.cutoutRect.bottom)
        fullRoot.removeDecorOuterScrim()
    }
}
