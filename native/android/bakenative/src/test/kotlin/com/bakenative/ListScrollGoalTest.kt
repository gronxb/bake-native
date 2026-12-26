package com.bakenative

import android.os.Looper
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import androidx.recyclerview.widget.RecyclerView
import java.io.File
import java.time.Duration
import kotlin.math.abs
import kotlin.math.roundToInt
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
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
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val shownActivity = ShownActivity()

    private val activity = shownActivity.activity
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

    /** Off: a row keeps the estimate until the test gives it a height. */
    private var draws = true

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

    private fun list(
        count: Int, flags: Int = 0, sized: Boolean = true, dynamic: Boolean = true, extent: (Int) -> Float = { 40f },
    ): BakeRecyclerList {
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
                if (draws && !drawPosted) {
                    drawPosted = true
                    list.post(::draw)
                }
            },
            onUnbind = null,
        )
        host.setListFlags(list, if (dynamic) LIST_FLAG_DYNAMIC_HEIGHT or flags else flags)
        host.setListConfig(list, count, 40f, horizontal)
        // Without the core a list with a row of 0 has all its rows as items.
        if (!draws) list.emptyRows.choice = null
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
            list.scrollToEnd(animated)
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
        list.scrollToEnd(animated = false)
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

    /** The rows on the screen that have a height in [heights] get it, one after the other as in a commit. */
    private fun measure(list: BakeRecyclerList, heights: (Int) -> Float?) {
        val onScreen = (0 until list.childCount).map { list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(list.getChildAt(it))) }
        for (slot in slots.indices) {
            val row = list.boundRowForSlotForTest(slot)
            if (row in onScreen) heights(row)?.let { root.host.setFrame(slots[slot], 0f, 0f, 300f, it) }
        }
        rest(list)
    }

    private fun take(step: JSONObject, list: BakeRecyclerList) {
        fun ints(name: String) = step.getJSONArray(name).let { all -> IntArray(all.length()) { all.getInt(it) } }
        fun number(name: String) = step.getDouble(name).toFloat()
        if (step.has("edits")) {
            val (old, new) = ints("keep")
            list.applyRows(BakeListRows(++seq, ints("edits"), old, new), step.getInt("count"))
        }
        if (step.has("count")) root.host.setListConfig(list, step.getInt("count"), 40f, false)
        if (step.has("view")) root.host.setFrame(list, 40f, 120f, 300f, number("view"))
        if (step.has("row")) list.applyScrollToIndex(++seq, step.getInt("row"), false)
        if (step.has("end")) list.scrollToEnd(animated = false)
        if (step.has("offset")) list.scrollToDp(0f, number("offset"), false)
        if (step.has("reader")) list.scrollBy(0, (number("reader") - offset(list)).roundToInt())
        rest(list)
        if (step.has("measure")) repeat(5) { measure(list) { number("measure") } }
        step.optJSONObject("heights")?.let { all ->
            measure(list) { row -> if (all.has("$row")) all.getDouble("$row").toFloat() else null }
        }
    }

    /** `docs/design/list-place/goals.json` on a screen of one pixel for each dp. [BakeListGlideTest] has the other screens. */
    @Test
    fun aScrollEndsWhereTheHistoriesSay() {
        draws = false
        val all = JSONObject(File("../../../docs/design/list-place/goals.json").readText()).getJSONArray("histories")
        val histories = (0 until all.length()).map(all::getJSONObject).filter { it.optDouble("pixels", 1.0) == 1.0 }
        assertEquals(25, histories.size)
        val wrong = histories.mapNotNull { history ->
            fun has(name: String) = history.optBoolean(name)
            assertEquals("SETUP", 40, history.getInt("estimate"))
            val flags = (if (has("sticky")) LIST_FLAG_STICKY_BOTTOM else 0) or (if (has("inverted")) LIST_FLAG_INVERTED else 0)
            val list = list(history.getInt("count"), flags, sized = false, dynamic = !has("fixed"))
            val steps = history.getJSONArray("steps")
            for (i in 0 until steps.length()) take(steps.getJSONObject(i), list)
            val want = history.getDouble("expected").toFloat()
            if (abs(offset(list) - want) <= 0.5f) null else "${history.getString("name")}: ${offset(list)}, not $want"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** RecyclerView scrolls by a wheel and still answers false, so only the place of the list shows it. */
    private fun wheel(list: BakeRecyclerList) {
        val pointer = MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_MOUSE }
        val at = MotionEvent.PointerCoords().apply { x = 100f; y = 60f; setAxisValue(MotionEvent.AXIS_VSCROLL, 1f) }
        val now = SystemClock.uptimeMillis()
        val event = MotionEvent.obtain(
            now, now, MotionEvent.ACTION_SCROLL, 1, arrayOf(pointer), arrayOf(at), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_MOUSE, 0,
        )
        list.dispatchGenericMotionEvent(event)
        event.recycle()
    }

    private val readers = listOf<Pair<String, (BakeRecyclerList) -> Unit>>(
        "a wheel" to ::wheel,
        "a screen reader" to { it.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD, null) },
        "a call of Android" to { it.scrollBy(0, -30) },
    )

    /** The rows at the goal have no height yet, so the scroll of the app is not over when the reader scrolls. */
    @Test
    fun eachScrollOfTheReaderEndsAJumpThatWaitsForHeights() {
        draws = false
        val wrong = readers.mapNotNull { (name, scroll) ->
            val list = list(41)
            list.applyScrollToIndex(++seq, 20, false)
            rest(list)
            assertEquals("SETUP: $name", 800f, offset(list), 0f)
            scroll(list)
            rest(list)
            val left = offset(list)
            measure(list) { 40f }
            if (left < 799f && abs(offset(list) - left) <= 1f) null else "$name: from $left to ${offset(list)}"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun eachScrollOfTheReaderEndsAnAnimation() {
        val wrong = readers.mapNotNull { (name, scroll) ->
            val list = list(41) { 40f }
            list.applyScrollToIndex(++seq, 5, true)
            repeat(6) { main.idleFor(Duration.ofMillis(16)) }
            assertTrue("SETUP: $name comes on the way", offset(list) in 1f..199f)
            scroll(list)
            rest(list)
            if (offset(list) < 199f) null else "$name: the list went on to ${offset(list)}"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** The finger only stops the list and does not move it. A row above gets higher after that. */
    @Test
    fun aTouchEndsAnAnimationWhereItIs() {
        val list = list(41) { 40f }
        list.applyScrollToIndex(++seq, 5, true)
        repeat(6) { main.idleFor(Duration.ofMillis(16)) }
        val left = offset(list)
        assertTrue("SETUP: it is on its way", left in 1f..199f)
        touch(list, MotionEvent.ACTION_DOWN)
        touch(list, MotionEvent.ACTION_UP)
        rest(list)
        assertEquals(left, offset(list), 1f)
    }

    private fun touch(list: BakeRecyclerList, action: Int, y: Float = 60f) {
        val now = SystemClock.uptimeMillis()
        val event = MotionEvent.obtain(now, now, action, 100f, y, 0)
        list.dispatchTouchEvent(event)
        event.recycle()
    }

    /** An app scrolls from `onPressIn`. The finger was there before the scroll, and it does not move. */
    @Test
    fun aFingerThatWasDownBeforeTheScrollDoesNotEndIt() {
        for (lifts in listOf(false, true)) {
            val list = list(41) { 40f }
            touch(list, MotionEvent.ACTION_DOWN)
            list.applyScrollToIndex(++seq, 5, true)
            repeat(6) { main.idleFor(Duration.ofMillis(16)) }
            assertTrue("SETUP: it is on its way", offset(list) in 1f..199f)
            if (lifts) touch(list, MotionEvent.ACTION_UP)
            rest(list)
            assertEquals("lifts on the way $lifts", 200f, offset(list), 1f)
            if (!lifts) touch(list, MotionEvent.ACTION_UP)
        }
    }

    /** These two have no row to go on to, so nothing would bring the list there after a stop on the way. */
    @Test
    fun aFingerFromBeforeThatLiftsDoesNotStopTheScroll() {
        val wrong = mutableListOf<String>()
        for (toEnd in listOf(false, true)) for (onButton in listOf(false, true)) {
            for (last in listOf(MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL)) {
                val list = list(41, if (toEnd) LIST_FLAG_STICKY_BOTTOM else 0) { 40f }
                if (toEnd) list.scrollBy(0, -200)
                rest(list)
                val start = offset(list)
                slots.forEach { it.isClickable = onButton }
                touch(list, MotionEvent.ACTION_DOWN)
                if (toEnd) list.scrollToEnd(animated = true) else list.scrollToDp(0f, 200f, true)
                repeat(6) { main.idleFor(Duration.ofMillis(16)) }
                val name = "to the end $toEnd, on a button $onButton, ${MotionEvent.actionToString(last)}"
                assertTrue("SETUP: $name: it is on its way", offset(list) in start + 1f..start + 199f)
                touch(list, last)
                rest(list)
                if (abs(offset(list) - start - 200f) > 1f) wrong += "$name: ${offset(list) - start}, not 200"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** RecyclerView does not see that lift, so it must not count the old finger into the next one. */
    @Test
    fun aNewFingerAfterThatLiftScrollsAsInAFreshList() {
        fun flick(list: BakeRecyclerList): Pair<Float, Float> {
            rest(list)
            assertEquals("SETUP: both start at the same place", 200f, offset(list), 0f)
            touch(list, MotionEvent.ACTION_DOWN, 100f)
            for (y in listOf(85f, 70f, 55f, 40f)) {
                main.idleFor(Duration.ofMillis(16))
                touch(list, MotionEvent.ACTION_MOVE, y)
            }
            val dragged = offset(list)
            touch(list, MotionEvent.ACTION_UP, 40f)
            rest(list)
            return dragged to offset(list)
        }
        val fresh = list(41) { 40f }
        fresh.scrollToDp(0f, 200f, false)
        val want = flick(fresh)
        assertTrue("SETUP: it drags and flings: $want", want.first > 200f && want.second > want.first + 10f)
        for (last in listOf(MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL)) {
            val list = list(41) { 40f }
            touch(list, MotionEvent.ACTION_DOWN)
            list.scrollToDp(0f, 200f, true)
            // Less than a drag, and against the way of the next finger.
            for (y in listOf(62f, 64f, 66f)) {
                main.idleFor(Duration.ofMillis(16))
                touch(list, MotionEvent.ACTION_MOVE, y)
            }
            assertTrue("SETUP: it is on its way", offset(list) in 1f..199f)
            touch(list, last, 66f)
            val got = flick(list)
            val name = MotionEvent.actionToString(last)
            assertEquals("$name: the drag", want.first, got.first, 1f)
            assertEquals("$name: the fling", want.second, got.second, 1f)
        }
    }

    /** The rows get higher only after that, and row 39 comes to the upper edge only when the scroll still goes on. */
    private fun assertGoesOn(name: String, between: (BakeRecyclerList) -> Unit) {
        draws = false
        val list = list(41)
        root.withDeferredListSync { root.host.applyListScrollToIndex(list, ++seq, 39, false) }
        rest(list)
        assertEquals("SETUP: $name: as near as the end lets it", 40, top(list, 39))
        between(list)
        rest(list)
        repeat(5) { measure(list) { 60f } }
        assertEquals(name, 0, top(list, 39))
    }

    @Test
    fun aScrollByNothingEndsNothing() = assertGoesOn("by 0") {
        it.scrollBy(0, 0)
        it.smoothScrollBy(0, 0)
        it.scrollBy(30, 0)
    }

    /** A field gets the focus in the event that scrolls to its row, and it is in view already. */
    @Test
    fun aFocusOnARowInViewDoesNotEndTheScroll() = assertGoesOn("focus") { list ->
        val row = slots[slots.indices.first { list.boundRowForSlotForTest(it) == 39 }]
        row.isFocusable = true
        row.isFocusableInTouchMode = true
        assertTrue("SETUP: it takes the focus", row.requestFocus())
    }

    /** Only a scroll of the app asks. A frame of the reader's scroll does not. */
    @Test
    fun aScrollOfTheReaderAsksTheCoreNothing() {
        val list = list(41) { 40f }
        scrollTo(list, 3, false)
        val before = coreListGoals.questions
        assertTrue("SETUP: the scroll of the app asked", before > 0)
        repeat(20) {
            list.scrollBy(0, 17)
            main.idleFor(Duration.ofMillis(16))
        }
        list.fling(0, 3000)
        rest(list)
        assertTrue("SETUP: the reader scrolled", offset(list) > 460f)
        assertEquals(before, coreListGoals.questions)
    }

    /** A `stickyToBottom` list follows its end from the call on, also while the scroll is on its way. */
    @Test
    fun anAnimatedScrollOfAStickyListToItsLastRowGoesToTheNewEnd() {
        for (toRow in listOf(true, false)) {
            val list = list(41, LIST_FLAG_STICKY_BOTTOM) { 40f }
            list.scrollBy(0, -200)
            rest(list)
            assertEquals("SETUP", 1320f, offset(list), 0f)
            if (toRow) list.applyScrollToIndex(++seq, 40, true) else list.scrollToEnd(animated = true)
            repeat(6) { main.idleFor(Duration.ofMillis(16)) }
            assertTrue("SETUP: it is on its way", offset(list) in 1321f..1519f)
            assertTrue("it follows its end on the way", list.metrics.isPinnedToBottom)
            root.host.setListConfig(list, 47, 40f, false)
            rest(list)
            assertEquals("to the row $toRow", 47 * 40f - 120f, offset(list), 1f)
        }
    }

    /**
     * The goal is past the last row, or the rows there never keep a height. The same
     * commits cost no more layouts than without a goal, neither one of them nor all together. The list without a goal
     * stands at the same place: which rows are in view, and which have a height already, also changes the layouts.
     */
    @Test
    fun aGoalThatIsNeverReachedMakesNoLoop() {
        val wrong = mutableListOf<String>()
        for (changes in listOf(false, true)) {
            var plain = IntArray(0)
            for (row in listOf(null, 40, 500, LIST_GOAL_END)) {
                val name = "goal ${row ?: "none"}, the rows ${if (changes) "get another height in each commit" else "have no height yet"}"
                draws = false
                val list = list(41)
                var layouts = 0
                list.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
                    // A task that posts itself again would never let `idleFor` end.
                    check(++layouts < 1000) { "$name: a loop of layouts" }
                }
                if (row == null) list.scrollToDp(0f, 41 * 40f - 120f, false) else list.applyScrollToIndex(++seq, row, false)
                main.idleFor(Duration.ofMillis(50))
                val jump = layouts
                val each = IntArray(50) { commit ->
                    val before = layouts
                    if (changes) {
                        height = { if (commit % 2 == 0) 70f else 20f }
                        // One commit, as the core makes it: the frames first, then the list once.
                        root.host.deferListSync = true
                        draw()
                        root.host.deferListSync = false
                        root.host.flushPendingListUpdates()
                    }
                    main.idleFor(Duration.ofMillis(16))
                    layouts - before
                }
                if (jump == 0) wrong += "SETUP: $name: the jump lays nothing out"
                if (changes && each.max() == 0) wrong += "SETUP: $name: a commit lays nothing out"
                if (row == null) {
                    plain = each
                    continue
                }
                val both = "${each.joinToString(" ")}, and ${plain.joinToString(" ")} without a goal"
                if (each.max() > plain.max()) wrong += "$name: more layouts in one commit: $both"
                if (each.sum() > plain.sum()) wrong += "$name: more layouts in all commits: $both"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    private companion object {
        const val SLOTS = 24
    }
}
