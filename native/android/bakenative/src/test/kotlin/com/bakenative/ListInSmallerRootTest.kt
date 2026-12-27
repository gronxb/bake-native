package com.bakenative

import android.app.Activity
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A list with a border and padding in a root that is smaller than its window and away from its corner. What the list tells
 * the core, what is on the screen and what a finger finds there are the same rows.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListInSmallerRootTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val touched = ArrayList<Int>()
    private val places = HashMap<Int, Triple<Int, Float, Float>>()
    private var offset = 0f

    private fun show(): Pair<FrameLayout, BakeRecyclerList> {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        val window = FrameLayout(activity)
        window.addView(root, FrameLayout.LayoutParams(300, 400).apply { leftMargin = 60; topMargin = 200 })
        activity.setContentView(window)
        window.measure(exactly(800), exactly(1200))
        window.layout(0, 0, 800, 1200)
        root.pageScrollView.applyFrame(0, 0, 300, 400)
        val list = BakeRecyclerList(activity)
        root.pageScrollView.addView(list)
        repeat(10) { slot ->
            val row = BakeView(activity)
            row.setOnTouchListener { _, _ -> touched.add(slot); false }
            row.applyFrame(0, 0, 136, 50)
            list.registerSlotDeferred(slot, row)
        }
        list.onSlotLayout = { slot, row, x, y -> places[slot] = Triple(row, x, y) }
        list.onScrollOffset = { _, y -> offset = y }
        list.applyFrameDeferred(40, 120, 240, 270)
        list.queueListEdges(BakeListEdges(10f, 20f, 30f, 40f, 2f, 2f, 2f, 2f))
        list.queueListConfig(10, 50f, false)
        list.flushPendingUpdates()
        return window to list
    }

    private fun exactly(size: Int) = View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY)

    /** The slots that a finger at a point of the window touches. */
    private fun FrameLayout.touch(x: Float, y: Float): List<Int> {
        touched.clear()
        val now = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_CANCEL)) {
            val event = MotionEvent.obtain(now, now, action, x, y, 0)
            dispatchTouchEvent(event)
            event.recycle()
        }
        return touched.distinct()
    }

    @Test
    fun whatTheListSaysIsWhereItsRowsAre() {
        val (window, list) = show()
        // Two parts of a commit and a scroll. Row 0 goes under the border.
        list.queueListEdges(BakeListEdges(10f, 20f, 60f, 40f, 2f, 2f, 2f, 2f))
        list.queueListConfig(12, 50f, false)
        list.queueScrollTo(0f, 20f, false)
        list.flushPendingUpdates()
        assertEquals(20f to 20f, offset to list.currentScrollOffsetDp().second)

        val shown = places.filterValues { it.first >= 0 }
        assertTrue("SETUP: rows 0, 1 and 2 have a slot", shown.values.map { it.first }.containsAll(listOf(0, 1, 2)))
        for ((slot, place) in shown) {
            val (row, x, y) = place
            val container = (0 until list.childCount).map { list.getChildAt(it) }
                .single { (list.getChildViewHolder(it) as SlotViewHolder).boundRow == row }
            // The bar of the activity is above `window`.
            val at = IntArray(2).also(container::getLocationInWindow)
            val corner = IntArray(2).also(window::getLocationInWindow)
            for (axis in 0..1) at[axis] -= corner[axis]
            assertEquals("slot $slot, row $row", listOf(100f + x, 320f + y - offset), at.map(Int::toFloat))
        }
        val slotOf0 = shown.entries.single { it.value.first == 0 }.key
        assertEquals("the border", emptyList<Int>(), window.touch(200f, 321f))
        assertEquals("the row below it", listOf(slotOf0), window.touch(200f, 322f))
        assertEquals("the padding beside it", emptyList<Int>(), window.touch(110f, 322f))
    }
}
