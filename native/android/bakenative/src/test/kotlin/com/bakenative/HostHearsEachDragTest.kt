package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.recyclerview.widget.LinearLayoutManager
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
    /** A native list of the app that scrolls sideways, as inside a `ViewPager2`, which this module does not have. */
    private class Pager(context: Context) : RecyclerView(context) {
        var asked = 0
        lateinit var firstPage: View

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

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val pager = Pager(activity)
    private val list = BakeRecyclerList(activity)

    init {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    /** [view] stands on the first of three pages, off its corner and smaller than it. */
    private fun show(view: View) {
        val page = FrameLayout(activity)
        page.addView(view, FrameLayout.LayoutParams(500, 700).apply { leftMargin = 60; topMargin = 200 })
        pager.firstPage = page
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

    /** One finger goes up by 200 px on the list and then drifts 200 px to the left. */
    private fun upAndThenLeft(end: Int) {
        val at = IntArray(2)
        list.getLocationInWindow(at)
        val x = at[0] + 300f
        val y = at[1] + 500f
        send(MotionEvent.ACTION_DOWN, x, y)
        for (i in 1..10) { pass(10); send(MotionEvent.ACTION_MOVE, x, y - 20 * i) }
        for (i in 1..10) { pass(10); send(MotionEvent.ACTION_MOVE, x - 20 * i, y - 200) }
        repeat(5) { pass(50); send(MotionEvent.ACTION_MOVE, x - 200, y - 200) }
        send(end, x - 200, y - 200)
        pass(50)
    }

    private fun assertHeard(vararg ends: Int) {
        ends.forEachIndexed { index, end ->
            val gesture = index + 1
            val before = list.computeVerticalScrollOffset()
            pager.asked = 0
            upAndThenLeft(end)
            assertTrue("SETUP: the list moves in gesture $gesture", list.computeVerticalScrollOffset() > before)
            assertTrue("the pager is asked in gesture $gesture: ${pager.asked} times", pager.asked > 0)
            assertEquals("the pager stays in gesture $gesture", 0, pager.computeHorizontalScrollOffset())
        }
    }

    private fun showBareList() {
        show(FrameLayout(activity).apply { addView(list) })
        fill()
    }

    // The controls: Android's own views pass the request on each time.

    @Test
    fun aPagerAroundTheBareListHearsThreeDrags() {
        showBareList()
        assertHeard(MotionEvent.ACTION_UP, MotionEvent.ACTION_UP, MotionEvent.ACTION_UP)
    }

    @Test
    fun aPagerAroundTheBareListHearsTheDragAfterACancelledOne() {
        showBareList()
        assertHeard(MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_UP)
    }

    @Test
    fun aPagerAroundTheRootHearsThreeDrags() {
        showInRoot()
        assertHeard(MotionEvent.ACTION_UP, MotionEvent.ACTION_UP, MotionEvent.ACTION_UP)
    }

    @Test
    fun aPagerAroundTheRootHearsTheDragAfterACancelledOne() {
        showInRoot()
        assertHeard(MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_UP)
    }

    /** Asks to be left alone when it is touched, as a list that already follows the finger does. */
    private class Greedy(context: Context) : View(context) {
        var forbids = true

        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (forbids && event.actionMasked == MotionEvent.ACTION_DOWN) parent.requestDisallowInterceptTouchEvent(true)
            return true
        }
    }

    private class Asked(context: Context) : BakeView(context) {
        val actions = ArrayList<Int>()

        override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
            actions += ev.actionMasked
            return false
        }
    }

    /** The request holds until its own gesture ends, and not longer. */
    private fun assertARequestHoldsForItsOwnGesture(end: Int) {
        val around = Asked(activity)
        val inner = Greedy(activity)
        around.applyFrame(0, 0, 500, 700)
        around.addView(inner)
        show(FrameLayout(activity).apply { addView(around) })
        inner.layout(0, 0, 500, 700)
        fun gesture(): List<Int> {
            around.actions.clear()
            send(MotionEvent.ACTION_DOWN, 200f, 500f)
            for (i in 1..3) send(MotionEvent.ACTION_MOVE, 200f, 500f - 5 * i)
            send(end, 200f, 485f)
            return around.actions.toList()
        }
        val down = MotionEvent.ACTION_DOWN
        val move = MotionEvent.ACTION_MOVE
        // Android asks no view about a cancel.
        val lift = if (end == MotionEvent.ACTION_UP) listOf(end) else emptyList()
        assertEquals("asked while the inner view forbids it", listOf(down), gesture())
        assertEquals("and in the next gesture too", listOf(down), gesture())
        inner.forbids = false
        assertEquals("asked again when nobody forbids it", listOf(down, move, move, move) + lift, gesture())
    }

    @Test
    fun aRequestHoldsUntilTheFingerLifts() = assertARequestHoldsForItsOwnGesture(MotionEvent.ACTION_UP)

    @Test
    fun aRequestHoldsUntilACancel() = assertARequestHoldsForItsOwnGesture(MotionEvent.ACTION_CANCEL)
}
