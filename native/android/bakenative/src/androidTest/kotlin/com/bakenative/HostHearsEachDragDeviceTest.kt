package com.bakenative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** `HostHearsEachDragTest` with a finger on a device: a pager of the app stays while a list inside a root scrolls (#1121). */
class HostHearsEachDragDeviceTest {
    private class Pager(context: Context, private val firstPage: View) : RecyclerView(context) {
        var asked = 0

        init {
            layoutManager = LinearLayoutManager(context, HORIZONTAL, false)
            adapter = object : Adapter<ViewHolder>() {
                override fun getItemCount() = 3

                override fun getItemViewType(position: Int) = position

                override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
                    val page = if (viewType == 0) firstPage else View(context)
                    page.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
                    return object : ViewHolder(page) {}
                }

                override fun onBindViewHolder(holder: ViewHolder, position: Int) = Unit
            }
        }

        override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
            if (disallowIntercept) asked++
            super.requestDisallowInterceptTouchEvent(disallowIntercept)
        }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun send(downTime: Long, action: Int, x: Float, y: Float) {
        val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
        try { instrumentation.sendPointerSync(event) } finally { event.recycle() }
    }

    /** One finger goes up on the list and then drifts to the left, each by [far] px, and rests before it lifts. */
    private fun upAndThenLeft(x: Float, y: Float, far: Float) {
        val downTime = SystemClock.uptimeMillis()
        send(downTime, MotionEvent.ACTION_DOWN, x, y)
        for (i in 1..10) { SystemClock.sleep(16); send(downTime, MotionEvent.ACTION_MOVE, x, y - far * i / 10) }
        for (i in 1..10) { SystemClock.sleep(16); send(downTime, MotionEvent.ACTION_MOVE, x - far * i / 10, y - far) }
        repeat(5) { SystemClock.sleep(50); send(downTime, MotionEvent.ACTION_MOVE, x - far, y - far) }
        send(downTime, MotionEvent.ACTION_UP, x - far, y - far)
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    @Test
    fun aPagerAroundTheRootStaysInThreeDrags() {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val dp = activity.resources.displayMetrics.density
        val (width, height) = (240 * dp).toInt() to (400 * dp).toInt()
        lateinit var pager: Pager
        lateinit var list: BakeRecyclerList
        lateinit var around: BakeView
        try {
            instrumentation.runOnMainSync {
                // Off the corner of the page and smaller than it, as a root of an app can be.
                around = BakeView(activity)
                // Its parent gives a BakeView only its place. The size is the frame from the core.
                around.applyFrame(0, 0, width, height)
                list = BakeRecyclerList(activity)
                around.addView(list)
                val page = FrameLayout(activity)
                page.addView(around, FrameLayout.LayoutParams(width, height).apply {
                    leftMargin = (24 * dp).toInt()
                    topMargin = (120 * dp).toInt()
                })
                pager = Pager(activity, page)
                activity.setContentView(pager)
                for (index in 0 until 100) {
                    val row = BakeView(activity)
                    row.applyFrame(0, 0, width, (60 * dp).toInt())
                    list.registerSlotDeferred(index, row)
                }
                list.queueListConfig(100, 60f, false)
                list.applyFrameDeferred(0, 0, width, height)
                list.flushPendingUpdates()
            }
            SystemClock.sleep(500)
            instrumentation.waitForIdleSync()
            val at = IntArray(2)
            instrumentation.runOnMainSync {
                list.getLocationOnScreen(at)
                assertEquals("SETUP: the size of the view around the list", width to height, around.width to around.height)
                assertTrue("SETUP: the pager can scroll", pager.canScrollHorizontally(1))
                assertTrue("SETUP: the list can scroll", list.canScrollVertically(1))
            }
            for (gesture in 1..3) {
                val before = list.computeVerticalScrollOffset()
                pager.asked = 0
                upAndThenLeft(at[0] + width * 0.8f, at[1] + height * 0.8f, 120 * dp)
                val asked = pager.asked
                Log.i("HostHearsEachDrag", "gesture $gesture: the list from $before to ${list.computeVerticalScrollOffset()} px, the pager at ${pager.computeHorizontalScrollOffset()} px, asked $asked times")
                assertTrue("SETUP: the list moves in gesture $gesture", list.computeVerticalScrollOffset() > before)
                assertEquals("the pager stays in gesture $gesture, asked $asked times", 0, pager.computeHorizontalScrollOffset())
                assertTrue("the pager is asked in gesture $gesture: $asked times", asked > 0)
            }
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}
