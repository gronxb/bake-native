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
 * Rule 8 of `docs/design/list-place.md`: a scroll to a row ends at that row, also when rows become another height on
 * the way. A list of 300 x 120 with an estimate of 40, whose rows get their height only when JavaScript has drawn them.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListScrollGoalTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private var height: (Int) -> Float = { 50f }
    private val rowOf = IntArray(SLOTS) { -1 }
    private var slots: List<View> = emptyList()
    private var drawPosted = false
    private var shown: BakeRecyclerList? = null
    private var seq = 0
    private var horizontal = false

    init {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    /** What JavaScript does after a bind: it draws the new rows in one commit. */
    private fun draw() {
        drawPosted = false
        for (slot in slots.indices) if (rowOf[slot] >= 0) {
            val along = height(rowOf[slot])
            root.host.setFrame(slots[slot], 0f, 0f, if (horizontal) along else 300f, if (horizontal) 300f else along)
        }
        root.host.flushPendingListUpdates()
    }

    private fun list(count: Int, flags: Int = 0, sized: Boolean = true, extent: (Int) -> Float): BakeRecyclerList {
        shown?.let { old ->
            old.setBindHandlers(null, null)
            (old.parent as ViewGroup).removeView(old)
        }
        height = extent
        rowOf.fill(-1)
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        main.idleFor(Duration.ofMillis(50))
        root.pageScrollView.applyFrame(0, 0, 600, 800)
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        shown = list
        slots = (0 until SLOTS).map { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        list.setBindHandlers(
            onBind = { slot, row ->
                rowOf[slot] = row
                if (!drawPosted) {
                    drawPosted = true
                    list.post(::draw)
                }
            },
            onUnbind = null,
        )
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT or flags)
        host.setListConfig(list, count, 40f, horizontal)
        if (sized) size(list)
        return list
    }

    private fun size(list: BakeRecyclerList) {
        root.host.setFrame(list, 40f, 120f, if (horizontal) 120f else 300f, if (horizontal) 300f else 120f)
        rest(list)
    }

    private fun offset(list: BakeRecyclerList) = list.currentScrollOffsetDp().let { (x, y) -> if (horizontal) x else y }

    /** Plays the frames until nothing moves for ten of them. */
    private fun rest(list: BakeRecyclerList) {
        var still = 0
        var frames = 0
        var last = Float.NaN
        while (still < 10) {
            assertTrue("the list never rests", frames++ < 600)
            main.idleFor(Duration.ofMillis(16))
            val now = offset(list)
            still = if (now == last && list.scrollState == RecyclerView.SCROLL_STATE_IDLE) still + 1 else 0
            last = now
        }
    }

    private fun scrollTo(list: BakeRecyclerList, row: Int, animated: Boolean) {
        list.applyScrollToIndex(++seq, row, animated)
        rest(list)
    }

    /** The top of [row] on the screen, or its left edge in a horizontal list, by its view and not by the numbers of the list. */
    private fun top(list: BakeRecyclerList, row: Int): Int? = (0 until list.childCount).map(list::getChildAt)
        .firstOrNull { list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(it)) == row }?.let { if (horizontal) it.left else it.top }

    /** A browser puts the row at the top, or as near as the end of the content lets it. */
    private fun place(row: Int, count: Int) = maxOf(0f, 120f - (row until count).sumOf { height(it).toDouble() }.toFloat())

    private fun assertEnds(name: String, extent: (Int) -> Float) {
        for (animated in listOf(false, true)) for (row in listOf(1, 20, 37, 39, 40)) {
            val list = list(41, extent = extent)
            scrollTo(list, row, animated)
            assertEquals("$name: row $row, animated $animated", place(row, 41), top(list, row)?.toFloat() ?: Float.NaN, 1f)
        }
    }

    @Test
    fun aScrollEndsAtItsRowWhenRowsAreHigherThanTheirEstimate() = assertEnds("higher") { 50f }

    @Test
    fun aScrollEndsAtItsRowWhenRowsAreLowerThanTheirEstimate() = assertEnds("lower") { 15f }

    @Test
    fun aScrollEndsAtItsRowWhenRowsHaveManyHeights() = assertEnds("many") { 12f + (it * 37) % 90 }

    @Test
    fun aScrollBackEndsAtItsRow() {
        for (animated in listOf(false, true)) {
            val list = list(41) { 50f }
            scrollTo(list, 40, false)
            scrollTo(list, 20, animated)
            assertEquals("animated $animated", 0, top(list, 20))
        }
    }

    @Test
    fun aScrollToTheEndEndsThere() {
        for (animated in listOf(false, true)) {
            val list = list(41) { 50f }
            list.scrollToDp(0f, 41 * 40f, animated)
            rest(list)
            assertEquals("animated $animated", 70, top(list, 40))
        }
    }

    @Test
    fun aScrollOfAnInvertedListEndsAtItsRow() {
        for (animated in listOf(false, true)) for (row in listOf(20, 40)) {
            val list = list(41, LIST_FLAG_INVERTED) { 50f }
            scrollTo(list, row, animated)
            assertEquals("row $row, animated $animated", if (row == 40) 0 else 70, top(list, row))
        }
    }

    @Test
    fun aScrollOfAHorizontalListEndsAtItsRow() {
        horizontal = true
        assertEnds("horizontal") { 50f }
    }

    /** A chat that opens at its last message: the scroll comes with the first commit. */
    @Test
    fun aScrollBeforeTheListHasASizeEndsAtItsRow() {
        for (inverted in listOf(false, true)) for (row in listOf(20, 39, 40)) {
            val list = list(41, if (inverted) LIST_FLAG_INVERTED else 0, sized = false) { 50f }
            list.applyScrollToIndex(++seq, row, false)
            size(list)
            val want = if (inverted) minOf(120f, (41 - row) * 50f) - 50f else place(row, 41)
            assertEquals("inverted $inverted, row $row", want, top(list, row)?.toFloat() ?: Float.NaN, 1f)
        }
    }

    /** Five rows come at the top after the jump, before the rows in view have their heights or the list has a size. */
    @Test
    fun aJumpGoesWithItsRowWhenRowsComeBeforeItIsMeasured() {
        for (sized in listOf(true, false)) for (row in listOf(39, 40)) {
            val list = list(41, sized = sized) { 50f }
            list.applyScrollToIndex(++seq, row, false)
            list.applyRows(BakeListRows(++seq, intArrayOf(0, 0, 5), 38, 43), 46)
            if (sized) rest(list) else size(list)
            assertEquals("row $row, sized $sized", place(row + 5, 46), top(list, row + 5)?.toFloat() ?: Float.NaN, 1f)
        }
    }

    /** The core chose the row by the flags of the same commit, so the list has to get them before the rows. */
    @Test
    fun aCommitWithNewFlagsAndANewRowTakesTheFlagsFirst() {
        val sticky = LIST_FLAG_STICKY_BOTTOM
        val inverted = LIST_FLAG_INVERTED
        fun check(name: String, start: Int, next: Int, at: Int, keep: Int, rows: List<Int>, before: List<Int?>) {
            val list = list(40, start) { 50f }
            assertEquals("SETUP: $name", before, rows.map { top(list, it) })
            list.queueRows(BakeListRows(++seq, intArrayOf(at, 0, 1), keep, keep))
            list.queueListConfig(41, 40f, false)
            list.queueListFlags(LIST_FLAG_DYNAMIC_HEIGHT or next)
            list.flushPendingUpdates()
            rest(list)
            assertEquals(name, listOf(20, 70), rows.map { top(list, it) })
        }
        val end = listOf(20, 70)
        check("sticky goes off at the end", sticky, 0, 39, 37, listOf(38, 39), end)
        check("sticky goes on at the top", 0, sticky, 39, 2, listOf(39, 40), listOf(null, null))
        val start = BakeListRows.AT_START
        check("inverted, sticky goes off", inverted or sticky, inverted, 1, start, listOf(1, 0), end)
        check("inverted, sticky goes on", inverted, inverted or sticky, 1, start, listOf(1, 0), end)
    }

    /** As on the web and on iOS: the end of before is no longer one, so the list stays at its rows. */
    @Test
    fun aJumpToTheEndDoesNotGoOnToRowsThatComeLater() {
        val list = list(41) { 50f }
        list.scrollToDp(0f, 41 * 40f, false)
        root.host.setListConfig(list, 46, 40f, false)
        root.host.flushPendingListUpdates()
        rest(list)
        assertEquals(0, top(list, 38))
    }

    /** The finger takes the list on its way. The goal is over then, also for the heights that come after it. */
    @Test
    fun aScrollOfTheReaderEndsTheScrollOfTheApp() {
        val list = list(41) { 50f }
        list.applyScrollToIndex(++seq, 38, true)
        repeat(6) { main.idleFor(Duration.ofMillis(16)) }
        assertTrue("SETUP: it is on its way", offset(list) > 0f && top(list, 38) == null)
        val down = SystemClock.uptimeMillis()
        fun touch(action: Int, y: Float) {
            val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, 100f, y, 0)
            list.dispatchTouchEvent(event)
            event.recycle()
            main.idleFor(Duration.ofMillis(100))
        }
        touch(MotionEvent.ACTION_DOWN, 90f)
        for (y in listOf(70f, 50f, 50f, 50f)) touch(MotionEvent.ACTION_MOVE, y)
        touch(MotionEvent.ACTION_UP, 50f)
        val left = offset(list)
        rest(list)
        assertEquals("the list stays where the finger left it", left, offset(list), 1f)
        assertEquals("row 38 is not there", null, top(list, 38))
    }

    /** It has no height on the way to learn: only the goal of the scroll and the fling before it count. */
    @Test
    fun aScrollOfTheAppEndsAFling() {
        for (animated in listOf(false, true)) {
            val list = list(41) { 40f }
            scrollTo(list, 8, false)
            list.fling(0, 3000)
            repeat(5) { main.idleFor(Duration.ofMillis(16)) }
            assertTrue("SETUP: it flings", list.currentScrollOffsetDp().second > 330f)
            scrollTo(list, 2, animated)
            assertEquals("animated $animated", 0, top(list, 2))
        }
    }

    /** The scroll is over: what comes later keeps the place of the reader. */
    @Test
    fun aScrollThatIsThereMovesNothingLater() {
        val list = list(41) { 50f }
        scrollTo(list, 40, false)
        root.host.setListConfig(list, 46, 40f, false)
        root.host.flushPendingListUpdates()
        rest(list)
        assertEquals("rows come at the end", 70, top(list, 40))
        height = { if (it == 40) 90f else 50f }
        draw()
        rest(list)
        assertEquals("the row grows", 70, top(list, 40))
    }

    private companion object {
        const val SLOTS = 24
    }
}
