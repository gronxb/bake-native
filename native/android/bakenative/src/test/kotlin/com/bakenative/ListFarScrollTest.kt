package com.bakenative

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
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
 * An animated scroll to a row far away costs the rows near its goal, not all the rows between: each row that
 * is bound is a row that JavaScript renders. 1,040 rows with an estimate of 50 in a list of 300 x 200.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListFarScrollTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private val binds = ArrayList<Int>()
    private var layouts = 0

    init {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    /** [height] is what a row measures once it is bound. With [known] all rows were on the screen before. */
    private fun list(flags: Int = LIST_FLAG_DYNAMIC_HEIGHT, known: Boolean = false, height: (Int) -> Float): BakeRecyclerList {
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        main.idleFor(Duration.ofMillis(50))
        root.pageScrollView.applyFrame(0, 0, 600, 800)
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        val slots: List<View> = (0 until 12).map { i ->
            (host.createView(VIEW_KIND_VIEW) as BakeView).also { host.insertChild(list, it, i) }
        }
        list.setBindHandlers(
            onBind = { slot, row ->
                binds.add(row)
                host.setFrame(slots[slot], 0f, 0f, 300f, height(row))
            },
            onUnbind = null,
        )
        host.setListFlags(list, flags)
        host.setListConfig(list, ROWS, 50f, false)
        if (known) for (row in 0 until ROWS) list.metrics.recordMeasuredExtent(row, height(row), 0f)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        main.idleFor(Duration.ofMillis(50))
        list.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> layouts++ }
        return list
    }

    /** Plays the animation to its end, with a frame each 16 ms. [early] runs after the first three. */
    private fun play(list: BakeRecyclerList, early: () -> Unit = {}) {
        assertEquals("SETUP: it animates", RecyclerView.SCROLL_STATE_SETTLING, list.scrollState)
        repeat(3) { main.idleFor(Duration.ofMillis(16)) }
        early()
        var frames = 0
        while (list.scrollState != RecyclerView.SCROLL_STATE_IDLE && frames++ < 600) main.idleFor(Duration.ofMillis(16))
        assertTrue("it ends", frames < 600)
        main.idleFor(Duration.ofMillis(50))
    }

    /** Four viewports of rows as high as the estimate, and the one that the edge cuts. */
    private fun assertCost(what: String) {
        println("$what: ${binds.size} binds of ${binds.toSet().size} rows, $layouts layouts")
        assertTrue("$what: ${binds.size} rows bound, not more than 17", binds.size <= 17)
        assertTrue("$what: $layouts layouts, not more than 17", layouts <= 17)
    }

    private fun assertRowAtTop(list: BakeRecyclerList, row: Int) =
        assertEquals(list.metrics.rowTopDp(row), list.currentScrollOffsetDp().second, 1f)

    private fun assertAtEnd(list: BakeRecyclerList) =
        assertEquals(list.metrics.maxScrollDp(), list.currentScrollOffsetDp().second, 1f)

    private fun startCount() {
        binds.clear()
        layouts = 0
    }

    @Test
    fun toTheEndOverRowsAsHighAsTheEstimate() {
        val list = list { 50f }
        startCount()
        list.scrollToDp(0f, ROWS * 50f, animated = true)
        play(list)
        assertCost("to the end, 50")
        assertAtEnd(list)
    }

    @Test
    fun toTheEndOverRowsThatWereNeverMeasured() {
        val list = list { 70f }
        startCount()
        list.scrollToDp(0f, ROWS * 50f, animated = true)
        play(list)
        assertCost("to the end, 70, new")
        assertAtEnd(list)
    }

    @Test
    fun toTheEndOverRowsThatWereOnTheScreenBefore() {
        val height = { row: Int -> if (row % 2 == 0) 50f else 90f }
        val list = list(known = true, height = height)
        startCount()
        list.scrollToDp(0f, list.metrics.maxScrollDp(), animated = true)
        play(list)
        assertCost("to the end, 50 and 90, known")
        assertAtEnd(list)
    }

    @Test
    fun aListThatStaysAtItsEndAnimatesTheLastPieceOverKnownRows() {
        val list = list(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM, known = true) { 60f }
        list.scrollToDp(0f, 0f, animated = false)
        startCount()
        list.scrollToDp(0f, list.metrics.maxScrollDp(), animated = true)
        play(list) {
            assertTrue("it is still on its way", list.metrics.maxScrollDp() - list.currentScrollOffsetDp().second > 20f)
        }
        assertCost("to the end, stickyToBottom")
        assertAtEnd(list)
    }

    @Test
    fun toARowInTheMiddle() {
        val list = list { 50f }
        startCount()
        list.applyScrollToIndex(1, 520, animated = true)
        play(list)
        assertCost("to row 520")
        assertRowAtTop(list, 520)
    }

    @Test
    fun backToTheFirstRow() {
        val list = list { 50f }
        list.scrollToDp(0f, ROWS * 50f, animated = false)
        startCount()
        list.applyScrollToIndex(1, 0, animated = true)
        play(list)
        assertCost("back to row 0")
        assertRowAtTop(list, 0)
    }

    @Test
    fun aListThatStaysAtItsEndIsThereAtOnceWhenARowThereGetsANewHeight() {
        val list = list(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM) { 70f }
        list.scrollToDp(0f, 0f, animated = false)
        startCount()
        list.scrollToDp(0f, list.metrics.maxScrollDp(), animated = true)
        play(list) { assertAtEnd(list) }
        assertCost("to the end, stickyToBottom, new")
        assertAtEnd(list)
    }

    @Test
    fun rowsThatComeOnTheWayTakeTheGoalWithThem() {
        val list = list { 70f }
        list.applyScrollToIndex(1, 520, animated = true)
        repeat(5) { main.idleFor(Duration.ofMillis(16)) }
        val first = binds.last()
        root.host.applyListRows(list, 1, intArrayOf(0, 0, 2), first, first + 2)
        play(list)
        assertRowAtTop(list, 522)
    }

    @Test
    fun aFingerStopsItOnTheWay() = fingerAfter(frames = 5)

    @Test
    fun aFingerStopsItRightAfterTheJump() = fingerAfter(frames = 0)

    private fun fingerAfter(frames: Int) {
        val list = list { 70f }
        list.applyScrollToIndex(1, 520, animated = true)
        repeat(frames) { main.idleFor(Duration.ofMillis(16)) }
        assertEquals("SETUP: it animates", RecyclerView.SCROLL_STATE_SETTLING, list.scrollState)
        val down = SystemClock.uptimeMillis()
        touch(list, down, MotionEvent.ACTION_DOWN)
        main.idleFor(Duration.ofMillis(40))
        val stopped = list.currentScrollOffsetDp().second
        assertTrue("it is not at its goal", list.metrics.rowTopDp(520) - stopped > 20f)
        touch(list, down, MotionEvent.ACTION_UP)
        main.idleFor(Duration.ofMillis(2000))
        assertEquals(stopped, list.currentScrollOffsetDp().second, 0.5f)
    }

    private fun touch(list: BakeRecyclerList, down: Long, action: Int) {
        val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, 150f, 100f, 0)
        try { list.dispatchTouchEvent(event) } finally { event.recycle() }
    }

    @Test
    fun theJumpIsOneScrollEventAndTheEndComesOnce() {
        val list = list { 50f }
        val offsets = ArrayList<Float>()
        var ends = 0
        list.onScrollEvent = { _, y, _, _, _, _, _ ->
            offsets.add(y)
            if (y == list.metrics.maxScrollDp()) ends++
        }
        list.scrollToDp(0f, ROWS * 50f, animated = true)
        play(list)
        assertEquals("two viewports before the end", ROWS * 50f - 600f, offsets.first(), 1f)
        assertEquals("it never goes back", offsets.sorted(), offsets)
        assertEquals("one event at the end", 1, ends)
    }

    private companion object {
        const val ROWS = 1040
    }
}
