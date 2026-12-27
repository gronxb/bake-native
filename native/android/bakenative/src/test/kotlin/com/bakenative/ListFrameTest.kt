package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A `<List>` the core lays out with no height (its rows overflow it, parity5 rn-migration) is
 * still at its frame, 0 tall, as Chromium's box is: [8, 130, 374, 0], not left at its old place.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ListFrameTest {
    @get:Rule val coreListGoals = CoreListGoals()

    @Test
    fun aListWithNoHeightIsAtItsFrame() {
        val list = BakeRecyclerList(RuntimeEnvironment.getApplication())
        list.applyFrame(8, 130, 382, 130)
        assertEquals(listOf(8, 130, 374, 0), listOf(list.left, list.top, list.width, list.height))
        // And again after it had a size.
        list.applyFrame(8, 20, 382, 84)
        list.applyFrame(8, 130, 382, 130)
        assertEquals(listOf(8, 130, 374, 0), listOf(list.left, list.top, list.width, list.height))
    }

    @Test
    fun deferredLayoutUsesFinalConfigAndIndexBeforeProcessingReentrantCommands() {
        val context = RuntimeEnvironment.getApplication()
        val list = BakeRecyclerList(context)
        val density = context.resources.displayMetrics.density
        val width = (200 * density).toInt()
        val height = (100 * density).toInt()
        repeat(8) { list.registerSlotDeferred(it, BakeView(context)) }
        var queued = false
        list.setBindHandlers(onBind = { _, _ ->
            if (!queued) {
                queued = true
                list.queueScrollToIndex(2, 2, false)
            }
        }, onUnbind = null)
        // The layout comes last here, and is applied first. Of the two scrolls the app asked for the offset last, so it wins.
        // A bind during the layout asks later still, and that waits for the next flush.
        list.queueScrollToIndex(1, 5, false)
        list.queueScrollTo(50f, 0f, false)
        list.queueListConfig(20, 50f, true)
        list.queueRows(BakeListRows(1, intArrayOf(0, 0, 3), BakeListRows.AT_START, BakeListRows.AT_START))
        list.queueListFlags(LIST_FLAG_DYNAMIC_HEIGHT)
        list.applyFrameDeferred(0, 0, width, height)
        list.flushPendingUpdates()
        assertEquals(20, list.metrics.itemCount)
        assertEquals(LIST_FLAG_DYNAMIC_HEIGHT, list.metrics.flags)
        assertEquals(200f, list.metrics.viewportExtentDp, 1f)
        assertEquals(50f, list.currentScrollOffsetDp().first, 1f)
        assertEquals(0f, list.currentScrollOffsetDp().second, 0f)

        list.flushPendingUpdates()
        assertEquals(100f, list.currentScrollOffsetDp().first, 1f)
        list.queueRows(BakeListRows(1, intArrayOf(0, 0, 3), BakeListRows.AT_START, BakeListRows.AT_START))
        list.queueScrollToIndex(2, 7, false)
        list.flushPendingUpdates()
        assertEquals(20, list.metrics.itemCount)
        assertEquals(100f, list.currentScrollOffsetDp().first, 1f)
    }
}
