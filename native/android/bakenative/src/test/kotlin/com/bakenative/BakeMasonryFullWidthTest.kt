package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class BakeMasonryFullWidthTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val coreMasonry = CoreMasonryRule()
    @get:Rule val shownActivity = ShownActivity()

    private val host = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(shownActivity.activity).host } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }

    @Test
    fun headerAndSectionApplyAfterConfigAndBeforeScrollGoals() {
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        host.deferListSync = true
        host.applyListFullWidthRows(list, intArrayOf(2))
        host.setListFlags(list, masonryListFlags(columns = 2, dynamicHeight = true))
        host.setListConfigImpl(list, 5, 100f, false, 8f, 8f)
        host.applyListFullWidthRows(list, intArrayOf(0, 3))
        host.deferListSync = false
        host.flushPendingListUpdates()
        val metrics = list.metrics
        metrics.setViewportExtent(100f)
        val layout = requireNotNull(metrics.masonryLayout)
        listOf(90f, 100f, 150f, 70f, 100f).forEachIndexed { row, h -> metrics.recordMeasuredExtent(row, h, 0f) }
        assertEquals(listOf(0f, 98f, 98f, 256f, 334f), (0..4).map { metrics.rowTopDp(it) })
        assertEquals(256f, metrics.offsetOf(3), 0.01f)
        assertEquals(5, layout.queryBand(0f, 440f, 408f))
        val widths = (0..4).associate { layout.bandIndices[it] to layout.bandFrames[it * 4 + 2] }
        assertEquals(mapOf(0 to 408f, 1 to 200f, 2 to 200f, 3 to 408f, 4 to 200f), widths)
    }

    @Test
    fun sameCountSpanAndClearRejectThePreviousWidthMeasurement() {
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        host.setListFlags(list, masonryListFlags(columns = 2, dynamicHeight = true))
        host.setListConfigImpl(list, 5, 100f, false, 8f, 8f)
        val layout = requireNotNull(list.metrics.masonryLayout)
        list.metrics.recordMeasuredExtent(1, 120f, 0f)
        assertTrue(layout.isMeasured(1))
        host.applyListFullWidthRows(list, intArrayOf(1))
        assertFalse(layout.isMeasured(1))
        assertFalse(layout.acceptsWidth(1, 200f, 408f, 1f))
        assertTrue(layout.acceptsWidth(1, 408f, 408f, 1f))
        list.metrics.recordMeasuredExtent(1, 60f, 0f)
        host.deferListSync = true
        host.applyListFullWidthRows(list, intArrayOf())
        host.deferListSync = false
        host.flushPendingListUpdates()
        assertFalse(layout.isMeasured(1))
        assertFalse(layout.acceptsWidth(1, 408f, 408f, 1f))
        assertTrue(layout.acceptsWidth(1, 200f, 408f, 1f))
        assertEquals(0f, list.metrics.rowTopDp(1), 0.01f)
    }
}
