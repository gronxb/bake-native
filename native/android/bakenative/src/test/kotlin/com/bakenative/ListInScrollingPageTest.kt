package com.bakenative

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
 * Which scroller a finger moves, when the page can scroll too (#1107). As in Chromium: the innermost one on the axis
 * of the drag that can still move takes it, and keeps it until the finger lifts.
 *
 * The page is 8 px taller than its root. The root is smaller than the window and does not start at its corner.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListInScrollingPageTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val page get() = root.pageScrollView
    private val main = shadowOf(Looper.getMainLooper())

    init {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    /** Puts [content] into a page that can scroll by 8 px. */
    private fun show(content: View) {
        val window = FrameLayout(activity)
        window.addView(root, FrameLayout.LayoutParams(WIDTH, HEIGHT).apply { leftMargin = 60; topMargin = 200 })
        activity.setContentView(window)
        pass(50)
        page.applyFrame(0, 0, WIDTH, HEIGHT)
        val body = BakeView(activity)
        page.addView(body)
        body.applyFrame(0, 0, WIDTH, HEIGHT + 8)
        body.addView(content)
        if (content is BakeRecyclerList) fill(content)
        pass(50)
        assertTrue("the page can scroll", page.canScrollVertically(1))
    }

    private var rows = 2000
    private var sideways = false

    private fun list(count: Int = 2000, horizontal: Boolean = false): BakeRecyclerList {
        rows = count
        sideways = horizontal
        return BakeRecyclerList(activity)
    }

    /** The core lays the slots out; without it they have no size. */
    private fun fill(list: BakeRecyclerList) {
        for (index in 0 until minOf(rows, 40)) {
            val row = BakeView(activity)
            if (sideways) row.applyFrame(0, 0, 60, HEIGHT) else row.applyFrame(0, 0, WIDTH, 60)
            list.registerSlotDeferred(index, row)
        }
        list.queueListConfig(rows, 60f, sideways)
        list.applyFrameDeferred(0, 0, WIDTH, HEIGHT)
        list.flushPendingUpdates()
        pass(50)
    }

    /** A `ScrollView` whose content is [width] x [height]. */
    private fun scroll(width: Int, height: Int, inside: View? = null): BakeScroll {
        val scroll = BakeScroll(activity)
        scroll.applyFrame(0, 0, WIDTH, HEIGHT)
        val content = BakeView(activity)
        scroll.addView(content)
        content.applyFrame(0, 0, width, height)
        if (inside != null) content.addView(inside)
        return scroll
    }

    private fun field(): BakeTextInput {
        val field = BakeTextInput(activity, multiline = true)
        field.applyControlValue((1..200).joinToString("\n") { "line $it" }, false)
        field.applyFrame(0, 0, WIDTH, HEIGHT)
        return field
    }

    private fun pass(ms: Long) = main.idleFor(Duration.ofMillis(ms))

    private var downTime = 0L

    private fun send(action: Int, x: Float, y: Float) {
        if (action == MotionEvent.ACTION_DOWN) downTime = SystemClock.uptimeMillis()
        val ev = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
        try { activity.window.decorView.dispatchTouchEvent(ev) } finally { ev.recycle() }
    }

    /** One finger from the middle of the root along [points], each a distance from where it went down. No fling. */
    private fun drag(vararg points: Pair<Int, Int>) {
        val at = IntArray(2)
        root.getLocationInWindow(at)
        val x = at[0] + WIDTH / 2f
        val y = at[1] + HEIGHT / 2f
        send(MotionEvent.ACTION_DOWN, x, y)
        var last = 0 to 0
        for (point in points) {
            for (i in 1..8) {
                pass(10)
                val dx = last.first + (point.first - last.first) * i / 8f
                val dy = last.second + (point.second - last.second) * i / 8f
                send(MotionEvent.ACTION_MOVE, x + dx, y + dy)
            }
            last = point
        }
        repeat(5) {
            pass(50)
            send(MotionEvent.ACTION_MOVE, x + last.first, y + last.second)
        }
        send(MotionEvent.ACTION_UP, x + last.first, y + last.second)
        pass(50)
    }

    /** The finger went 320 px. A scroller starts to move after the touch slop, or with the move after it. */
    private fun assertFollows(what: String, moved: Int) =
        assertTrue("$what follows the finger: it moved $moved px, the page is at ${page.scrollY}", moved in 250..320)

    private val BakeRecyclerList.offset get() = computeVerticalScrollOffset()

    // A list that can still move.

    @Test
    fun aDragOnAListMovesTheListAndNotThePage() {
        val list = list()
        show(list)
        drag(0 to -320)
        assertFollows("the list", list.offset)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun theSecondDragMovesTheListToo() {
        val list = list()
        show(list)
        drag(0 to -320)
        val first = list.offset
        drag(0 to -320)
        assertFollows("the list", list.offset - first)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aDragDownInTheMiddleOfAListMovesTheListBack() {
        val list = list()
        show(list)
        list.scrollBy(0, 1000)
        page.scrollTo(0, 8)
        drag(0 to 320)
        assertFollows("the list", 1000 - list.offset)
        assertEquals("the page stays", 8, page.scrollY)
    }

    @Test
    fun aDragThatReachesTheEndOfTheListStaysWithTheList() {
        val list = list()
        show(list)
        list.scrollToPosition(rows - 1)
        pass(50)
        list.scrollBy(0, -100)
        drag(0 to -320)
        assertFalse("the list reached its end", list.canScrollVertically(1))
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aSlantedDragAlongAHorizontalListMovesTheList() {
        val list = list(horizontal = true)
        show(list)
        // 40 px to the left and 20 up in the first move: both are past the slop, which is 16 px here.
        drag(-320 to -160)
        assertFollows("the list", list.computeHorizontalScrollOffset())
        assertEquals("the page stays", 0, page.scrollY)
    }

    // A list that cannot move that way.

    @Test
    fun aDragUpAtTheEndOfAListMovesThePage() {
        val list = list()
        show(list)
        list.scrollToPosition(rows - 1)
        pass(50)
        val end = list.offset
        assertFalse(list.canScrollVertically(1))
        drag(0 to -320)
        assertEquals("the page moves to its end", 8, page.scrollY)
        assertEquals("the list stays", end, list.offset)
    }

    @Test
    fun aDragDownAtTheStartOfAListMovesThePageBack() {
        val list = list()
        show(list)
        page.scrollTo(0, 8)
        drag(0 to 320)
        assertEquals("the page moves to its start", 0, page.scrollY)
        assertEquals("the list stays", 0, list.offset)
    }

    @Test
    fun aDragThatThePageTookStaysWithThePage() {
        val list = list()
        show(list)
        page.scrollTo(0, 8)
        // Down to the start of the page, and up again: the list could follow the way up.
        drag(0 to 100, 0 to -220)
        assertEquals("the page goes back to its end", 8, page.scrollY)
        assertEquals("the list stays", 0, list.offset)
    }

    @Test
    fun aVerticalDragOnAHorizontalListMovesThePage() {
        val list = list(horizontal = true)
        show(list)
        drag(0 to -320)
        assertEquals("the page moves", 8, page.scrollY)
        assertEquals("the list stays", 0, list.computeHorizontalScrollOffset())
    }

    @Test
    fun aDragOnAListWithNothingToScrollMovesThePage() {
        val list = list(count = 3)
        show(list)
        assertFalse(list.canScrollVertically(1))
        drag(0 to -320)
        assertEquals("the page moves", 8, page.scrollY)
    }

    // Three levels.

    @Test
    fun aListInAScrollViewInThePageMovesFirst() {
        val list = list()
        val middle = scroll(WIDTH, HEIGHT + 500, list)
        show(middle)
        fill(list)
        drag(0 to -320)
        assertFollows("the list", list.offset)
        assertEquals("the scroll view stays", 0, middle.scrollY)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aListAtItsEndLeavesTheDragToTheScrollViewAroundIt() {
        val list = list()
        val middle = scroll(WIDTH, HEIGHT + 500, list)
        show(middle)
        fill(list)
        list.scrollToPosition(rows - 1)
        pass(50)
        drag(0 to -320)
        assertFollows("the scroll view", middle.scrollY)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aHorizontalScrollViewLeavesAVerticalDragToTheVerticalOneAroundIt() {
        val row = scroll(WIDTH + 1000, HEIGHT)
        val middle = scroll(WIDTH, HEIGHT + 500, row)
        show(middle)
        drag(0 to -320)
        assertFollows("the vertical scroll view", middle.scrollY)
        assertEquals("the horizontal one stays", 0, row.scrollX)
        assertEquals("the page stays", 0, page.scrollY)
    }

    // A list that is the outer one.

    /** A `ScrollView` that fills the row of 60 px under the finger. */
    private fun scrollInARowOf(list: BakeRecyclerList, content: Int): BakeScroll {
        val inner = scroll(WIDTH, content)
        val holder = list.getChildAt(HEIGHT / 2 / 60) as ViewGroup
        (holder.getChildAt(0) as BakeView).addView(inner)
        inner.applyFrame(0, 0, WIDTH, 60)
        return inner
    }

    @Test
    fun aScrollViewInARowOfAListMovesFirst() {
        val list = list()
        show(list)
        val inner = scrollInARowOf(list, 5000)
        drag(0 to -320)
        assertFollows("the scroll view", inner.scrollY)
        assertEquals("the list stays", 0, list.offset)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aScrollViewAtItsEndLeavesTheDragToTheListAroundIt() {
        val list = list()
        show(list)
        val inner = scrollInARowOf(list, 100)
        inner.scrollTo(0, 40)
        assertFalse(inner.canScrollVertically(1))
        drag(0 to -320)
        assertFollows("the list", list.offset)
        assertEquals("the page stays", 0, page.scrollY)
    }

    // The other scrollers.

    @Test
    fun aDragOnAScrollViewMovesTheScrollView() {
        val inner = scroll(WIDTH, 5000)
        show(inner)
        drag(0 to -320)
        assertFollows("the scroll view", inner.scrollY)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aDragOnAFieldWithManyLinesMovesItsText() {
        val field = field()
        show(field)
        assertTrue("the text is longer than the field", field.canScrollVertically(1))
        val before = field.scrollY
        drag(0 to -320)
        assertFollows("the text", field.scrollY - before)
        assertEquals("the page stays", 0, page.scrollY)
    }

    @Test
    fun aFieldAtItsLastLineLeavesTheDragToThePage() {
        val field = field()
        show(field)
        val shown = HEIGHT - field.totalPaddingTop - field.totalPaddingBottom
        field.scrollTo(0, field.layout.height - shown)
        assertFalse(field.canScrollVertically(1))
        drag(0 to -320)
        assertEquals("the page moves", 8, page.scrollY)
    }

    private companion object {
        const val WIDTH = 500
        const val HEIGHT = 700
    }
}
