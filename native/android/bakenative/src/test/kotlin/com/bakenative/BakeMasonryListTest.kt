package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import kotlin.math.abs

class BakeMasonryListTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @Test
    fun shortestColumnPlacementWithGaps() {
        val metrics = BakeListMetrics()
        metrics.setViewportExtent(400f)
        metrics.setFlags(masonryListFlags(columns = 2, dynamicHeight = true))
        metrics.setConfig(4, 100f, nextColumnGapDp = 8f, nextRowGapDp = 12f)

        val masonry = requireNotNull(metrics.masonryLayout)
        assertEquals(200f, masonry.columnWidthDp(408f), 0.01f)
        assertEquals(208f, masonry.columnLeftDp(1, 408f), 0.01f)

        metrics.recordMeasuredExtent(0, 200f, 0f)
        metrics.recordMeasuredExtent(1, 120f, 0f)

        assertEquals(0, masonry.itemColumn(0))
        assertEquals(0f, metrics.rowTopDp(0), 0.01f)
        assertEquals(1, masonry.itemColumn(1))
        assertEquals(0f, metrics.rowTopDp(1), 0.01f)
        assertEquals(1, masonry.itemColumn(2))
        assertEquals(132f, metrics.rowTopDp(2), 0.01f)
        assertEquals(208f, masonry.itemLeftDp(2, 408f), 0.01f)

        metrics.recordMeasuredExtent(2, 60f, 0f)
        assertEquals(1, masonry.itemColumn(3))
        assertEquals(204f, metrics.rowTopDp(3), 0.01f)
    }

    @Test
    fun laterHeightChangeStaysInLockedColumn() {
        val metrics = BakeListMetrics()
        metrics.setViewportExtent(500f)
        metrics.setFlags(masonryListFlags(columns = 2, dynamicHeight = true))
        metrics.setConfig(4, 100f, nextColumnGapDp = 10f, nextRowGapDp = 10f)
        val masonry = requireNotNull(metrics.masonryLayout)

        metrics.recordMeasuredExtent(0, 100f, 0f)
        metrics.recordMeasuredExtent(1, 140f, 0f)
        metrics.recordMeasuredExtent(2, 100f, 0f)
        metrics.recordMeasuredExtent(3, 100f, 0f)
        assertEquals(0, masonry.itemColumn(2))
        assertEquals(110f, metrics.rowTopDp(2), 0.01f)

        metrics.recordMeasuredExtent(0, 220f, 0f)
        assertEquals(0, masonry.itemColumn(2))
        assertEquals(230f, metrics.rowTopDp(2), 0.01f)
        assertEquals(1, masonry.itemColumn(3))
        assertEquals(150f, metrics.rowTopDp(3), 0.01f)
    }

    @Test
    fun columnCountChangePreservesScrollAnchor() {
        val metrics = BakeListMetrics()
        metrics.setViewportExtent(400f)
        metrics.setFlags(masonryListFlags(columns = 2, dynamicHeight = true))
        metrics.setConfig(60, 150f, nextColumnGapDp = 8f, nextRowGapDp = 8f)

        val scroll2 = metrics.scrollOffsetForIndexDp(20)
        metrics.currentScrollOffsetDp = scroll2
        metrics.setFlags(masonryListFlags(columns = 3, dynamicHeight = true))

        assertTrue(abs(metrics.rowTopDp(20) - metrics.currentScrollOffsetDp) <= 1f)
    }
}
