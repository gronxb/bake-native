package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import androidx.recyclerview.widget.RecyclerView
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer

/**
 * A list that follows the finger asks every view around it not to take the touch. A native pager of the app around the
 * root has to hear that in each gesture, not only in the first one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = "w800dp-h1200dp-mdpi")
class HostHearsEachDragTest {
    /** A native scroller of the app that scrolls sideways, as a pager does. */
    private class Pager(context: Context) : HorizontalScrollView(context) {
        var asked = 0

        override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
            if (disallowIntercept) asked++
            super.requestDisallowInterceptTouchEvent(disallowIntercept)
        }
    }

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val pager = Pager(activity)
    private val list = BakeRecyclerList(activity)

    init {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    /** [view] stands in the pager, off its corner and smaller than it. The pager can scroll by 700 px. */
    private fun show(view: View) {
        val pages = FrameLayout(activity)
        pages.addView(View(activity), FrameLayout.LayoutParams(1500, 1000))
        pages.addView(view, FrameLayout.LayoutParams(500, 700).apply { leftMargin = 60; topMargin = 200 })
        pager.addView(pages)
        activity.setContentView(pager)
        pass(50)
        assertTrue("SETUP: the pager can scroll", pager.canScrollHorizontally(1))
    }

    private fun fill() {
        for (index in 0 until 40) {
            val row = BakeView(activity)
            row.applyFrame(0, 0, 500, 60)
            list.registerSlotDeferred(index, row)
        }
        list.queueListConfig(2000, 60f, false)
        list.applyFrameDeferred(0, 0, 500, 700)
        list.flushPendingUpdates()
        pass(50)
    }

    private fun showInRoot() {
        val root = run {
            BakeNativeRootView.skipNativeInitForTest = true
            try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        }
        show(root)
        root.pageScrollView.applyFrame(0, 0, 500, 700)
        root.pageScrollView.addView(list)
        fill()
    }

    private var downTime = 0L

    private fun send(action: Int, x: Float, y: Float) {
        if (action == MotionEvent.ACTION_DOWN) downTime = SystemClock.uptimeMillis()
        val ev = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
        try { activity.window.decorView.dispatchTouchEvent(ev) } finally { ev.recycle() }
    }

    /** One finger goes up by 200 px on the list and then drifts 200 px to the left, before it lifts. */
    private fun upAndThenLeft() {
        val at = IntArray(2)
        list.getLocationInWindow(at)
        val x = at[0] + 300f
        val y = at[1] + 500f
        send(MotionEvent.ACTION_DOWN, x, y)
        for (i in 1..10) { pass(10); send(MotionEvent.ACTION_MOVE, x, y - 20 * i) }
        for (i in 1..10) { pass(10); send(MotionEvent.ACTION_MOVE, x - 20 * i, y - 200) }
        repeat(5) { pass(50); send(MotionEvent.ACTION_MOVE, x - 200, y - 200) }
        send(MotionEvent.ACTION_UP, x - 200, y - 200)
        pass(50)
    }

    private fun assertHeardTwice() {
        for (gesture in 1..2) {
            val before = list.computeVerticalScrollOffset()
            pager.asked = 0
            upAndThenLeft()
            assertTrue("SETUP: the list moves in gesture $gesture", list.computeVerticalScrollOffset() > before)
            assertTrue("the pager is asked in gesture $gesture: ${pager.asked} times", pager.asked > 0)
            assertEquals("the pager stays in gesture $gesture", 0, pager.scrollX)
        }
    }

    /** The control: Android's own views pass the request on each time. */
    @Test
    fun aPagerAroundTheBareListHearsEachDrag() {
        show(FrameLayout(activity).apply { addView(list as RecyclerView) })
        fill()
        assertHeardTwice()
    }

    @Test
    fun aPagerAroundTheRootHearsEachDrag() {
        showInRoot()
        assertHeardTwice()
    }
}
