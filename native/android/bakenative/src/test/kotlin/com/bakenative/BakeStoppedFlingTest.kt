package com.bakenative

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ScrollView
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer

/**
 * A touch that stops a coasting scroll only stops it. Every fling here comes from a real drag
 * through the window, and each test first shows that the content still moves.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = "w800dp-h1200dp-mdpi")
class BakeStoppedFlingTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private val pointerDowns = mutableListOf<Long>()
    private var clicks = 0

    init {
        // Frames follow the test's clock. By default one idle call plays a whole fling to its end.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        root.host.onDispatchEventFlags = { node, type, _, _ ->
            if (type == "pointerdown") pointerDowns.add(node)
            0
        }
    }

    private fun pressable(id: Long = 2L): BakeView = BakeView(activity).also { view ->
        root.host.setHandlers(view, id, HANDLER_PRESS or HANDLER_POINTER)
        view.setOnClickListener { clicks++ }
    }

    /** A page of [height] px whose whole content is one pressable. */
    private fun page(height: Int = 40_000, content: View = pressable()): BakeScroll {
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        pass(50)
        val page = root.pageScrollView
        page.applyFrame(0, 0, 600, 800)
        page.addView(content)
        place(content, 0, 0, 600, height)
        return page
    }

    /** 2000 rows of 60 px, each one a pressable. */
    private fun list(): BakeRecyclerList {
        val list = BakeRecyclerList(activity)
        page(height = 800, content = list)
        val rows = (0 until 40).map { pressable(100L + it) }
        rows.forEachIndexed { index, row ->
            // The core lays the slots out; without it they have no size.
            row.applyFrame(0, 0, 600, 60)
            list.registerSlotDeferred(index, row)
        }
        list.queueListConfig(2000, 60f, false)
        list.applyFrameDeferred(0, 0, 600, 800)
        list.flushPendingUpdates()
        pass(50)
        return list
    }

    private fun place(view: View, l: Int, t: Int, r: Int, b: Int) {
        if (view is BakeView) view.applyFrame(l, t, r, b) else view.layout(l, t, r, b)
    }

    private var downTime = 0L

    private fun send(action: Int, x: Float, y: Float, target: View = activity.window.decorView) {
        if (action == MotionEvent.ACTION_DOWN) downTime = SystemClock.uptimeMillis()
        val ev = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
        try { target.dispatchTouchEvent(ev) } finally { ev.recycle() }
    }

    /** Layout and drawing wait for a frame, so time has to pass for them too. */
    private fun pass(ms: Long) = main.idleFor(Duration.ofMillis(ms))

    /** Window coordinates of a point in [view]. */
    private fun at(view: View, x: Float, y: Float): Pair<Float, Float> {
        val loc = IntArray(2)
        view.getLocationInWindow(loc)
        return loc[0] + x to loc[1] + y
    }

    private fun fling(view: View, up: Boolean = true) {
        val (x, y) = at(view, 100f, if (up) 600f else 100f)
        val step = if (up) -40f else 40f
        send(MotionEvent.ACTION_DOWN, x, y)
        for (i in 1..8) {
            pass(10)
            send(MotionEvent.ACTION_MOVE, x, y + step * i)
        }
        send(MotionEvent.ACTION_UP, x, y + step * 8)
        pointerDowns.clear()
        assertEquals("a drag is no click", 0, clicks)
    }

    private fun tap(view: View, x: Float = 100f, y: Float = 300f) {
        val (wx, wy) = at(view, x, y)
        send(MotionEvent.ACTION_DOWN, wx, wy)
        pass(40)
        send(MotionEvent.ACTION_UP, wx, wy)
        pass(50)
    }

    private fun assertCoasts(offset: () -> Int) {
        // Twice: a fling that ended within the first step moved too.
        repeat(2) {
            val before = offset()
            pass(50)
            assertNotEquals("the content must still coast", before, offset())
        }
    }

    private fun assertStopped(offset: () -> Int) {
        val before = offset()
        pass(500)
        assertEquals("the touch stops the content", before, offset())
    }

    @Test
    fun theTouchThatStopsThePageDoesNotClickAndTheNextOneDoes() {
        val page = page()
        fling(page)
        assertCoasts { page.scrollY }
        tap(page)
        assertStopped { page.scrollY }
        assertEquals(0, clicks)
        tap(page)
        assertEquals(1, clicks)
    }

    @Test
    fun theStoppingTouchStillSendsPointerdown() {
        val page = page()
        fling(page)
        assertCoasts { page.scrollY }
        tap(page)
        assertEquals(listOf(2L), pointerDowns)
    }

    @Test
    fun draggingOnFromTheStoppingTouchScrolls() {
        val page = page()
        fling(page)
        assertCoasts { page.scrollY }
        val (x, y) = at(page, 100f, 600f)
        send(MotionEvent.ACTION_DOWN, x, y)
        pass(200)
        val stopped = page.scrollY
        send(MotionEvent.ACTION_MOVE, x, y - 100f)
        send(MotionEvent.ACTION_MOVE, x, y - 200f)
        assertTrue("${page.scrollY} after $stopped", page.scrollY > stopped)
        send(MotionEvent.ACTION_CANCEL, x, y - 200f)
        pass(50)
        assertEquals(0, clicks)
    }

    @Test
    fun aNativeFieldUnderTheStoppingTouchDoesNotTakeTheFocus() {
        val content = BakeView(activity)
        val field = EditText(activity)
        val page = page(content = content)
        content.addView(field)
        place(field, 0, 0, 600, 40_000)
        fling(page)
        assertCoasts { page.scrollY }
        root.requestFocus()
        field.clearFocus()
        tap(page)
        assertFalse(field.isFocused)
        tap(page)
        assertTrue("a tap at rest focuses it", field.isFocused)
    }

    @Test
    fun aFlingThatReachedTheEndOfTheContentDoesNotTakeATap() {
        // 200 px to scroll: the fling has far more speed than room.
        val page = page(height = 1000)
        fling(page)
        pass(100)
        assertEquals(200, page.scrollY)
        tap(page)
        assertEquals(1, clicks)
    }

    /** Finger flings of one speed on [view], measured frame by frame. */
    private inner class Tail(val view: View, val offset: () -> Int, val toTop: () -> Unit) {
        private val moves: List<Int> = run {
            fling(view)
            List(400) {
                val before = offset()
                pass(16)
                offset() - before
            }.dropLastWhile { it == 0 }
        }

        private val last = moves.lastIndex

        /** The same fling again and a tap after [frames] frames. */
        private fun tapAfter(frames: Int) {
            toTop()
            pass(50)
            clicks = 0
            fling(view)
            repeat(frames) { pass(16) }
            tap(view)
        }

        fun check() {
            tapAfter(last)
            assertEquals("one more frame was to move, so the tap only stops: $moves", 0, clicks)
            tapAfter(last + 2)
            assertEquals("nothing moved in the last frame, so the tap presses: $moves", 1, clicks)
        }
    }

    @Test
    fun aFlingOfThePageTakesTapsUpToItsLastFrameAndNoLonger() {
        val page = page()
        Tail(page, { page.scrollY }) { page.scrollToDp(0f, 0f, animated = false) }.check()
    }

    @Test
    fun aFlingOfAListTakesTapsUpToItsLastFrameAndNoLonger() {
        val list = list()
        Tail(list, { list.computeVerticalScrollOffset() }) { list.scrollToPosition(0) }.check()
    }

    @Test
    fun anAnimatedScrollToDoesNotTakeATap() {
        val page = page()
        page.scrollToDp(0f, 2000f, animated = true)
        assertCoasts { page.scrollY }
        tap(page)
        assertEquals(1, clicks)
    }

    @Test
    fun theOuterFlingCountsForAScrollerInsideIt() {
        val content = BakeView(activity)
        val inner = BakeScroll(activity)
        val row = pressable()
        val page = page(content = content)
        content.addView(inner)
        inner.applyFrame(0, 0, 600, 40_000)
        inner.addView(row)
        row.applyFrame(0, 0, 600, 40_000)
        fling(page)
        assertCoasts { page.scrollY }
        tap(page)
        assertStopped { page.scrollY }
        assertEquals(0, clicks)
    }

    @Test
    fun aFlingBesideTheTouchDoesNotCount() {
        val content = BakeView(activity)
        val inner = BakeScroll(activity)
        val button = pressable(3L)
        page(height = 800, content = content)
        content.addView(inner)
        content.addView(button)
        inner.applyFrame(0, 0, 600, 700)
        button.applyFrame(0, 700, 600, 800)
        val row = BakeView(activity)
        inner.addView(row)
        row.applyFrame(0, 0, 600, 40_000)
        fling(inner)
        assertCoasts { inner.scrollY }
        tap(button, y = 50f)
        assertEquals(1, clicks)
    }

    /** A view of the app takes the stopping touch first, so the scroller that was to take it never sees it. */
    private fun aTouchTakenAwayFrom(scroller: ViewGroup, offset: () -> Int) {
        var intercepts = false
        val app = object : FrameLayout(activity) {
            override fun onInterceptTouchEvent(ev: MotionEvent) = intercepts
            override fun onTouchEvent(ev: MotionEvent) = intercepts
        }
        page(height = 800, content = app)
        app.addView(scroller)
        if (scroller is BakeScroll) scroller.applyFrame(0, 0, 600, 800) else scroller.layout(0, 0, 600, 800)
        fling(scroller)
        assertCoasts(offset)
        intercepts = true
        tap(scroller)
        intercepts = false
        assertEquals(0, clicks)
        pass(10_000)
        assertStopped(offset)
        tap(scroller)
        assertEquals("the next touch is not the one that stopped the scroll", 1, clicks)
    }

    @Test
    fun aStoppingTouchThatNeverReachesTheScrollerDoesNotEatTheNextTap() {
        val scroller = BakeScroll(activity)
        val row = pressable()
        scroller.addView(row)
        row.applyFrame(0, 0, 600, 40_000)
        aTouchTakenAwayFrom(scroller) { scroller.scrollY }
    }

    /**
     * A guard only. Before the fix this failed for the missing pointerdown and never showed the wrong
     * click of the row, which a real device did in 5 of 5 runs: the device run in #711 is the proof.
     */
    @Test
    fun aListThatCoastsTakesTheTouchAndItsRowStillGetsPointerdown() {
        val list = list()
        val offset = { list.computeVerticalScrollOffset() }
        fling(list)
        assertCoasts(offset)
        tap(list)
        assertStopped(offset)
        assertEquals(0, clicks)
        assertEquals("${pointerDowns}", 1, pointerDowns.size)
        tap(list)
        assertEquals(1, clicks)
    }

    @Test
    fun aClickFromAccessibilityWorksWhileThePageCoasts() {
        val row = pressable()
        val page = page(content = row)
        fling(page)
        assertCoasts { page.scrollY }
        assertTrue(row.performAccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, null))
        pass(50)
        assertEquals(1, clicks)
    }

    /** Android's own scroll view takes the touch before the root sees it, so no pointer event either. */
    @Test
    fun aScrollViewOfTheAppAroundASmallOffsetRootCounts() {
        val outer = ScrollView(activity)
        val column = FrameLayout(activity)
        outer.addView(column, FrameLayout.LayoutParams(600, 40_000))
        column.addView(root, FrameLayout.LayoutParams(400, 30_000).apply { leftMargin = 50; topMargin = 120 })
        activity.setContentView(outer, ViewGroup.LayoutParams(600, 800))
        pass(50)
        val row = pressable()
        root.pageScrollView.applyFrame(0, 0, 400, 30_000)
        root.pageScrollView.addView(row)
        row.applyFrame(0, 0, 400, 30_000)
        // Only a draw moves a ScrollView's fling on, and nothing draws here.
        val offset = { outer.computeScroll(); outer.scrollY }
        fling(outer)
        assertCoasts(offset)
        tap(outer)
        assertStopped(offset)
        assertEquals(0, clicks)
        tap(outer)
        assertEquals(1, clicks)
    }
}
