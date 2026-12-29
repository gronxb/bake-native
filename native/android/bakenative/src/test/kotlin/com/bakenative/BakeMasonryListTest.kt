package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import kotlin.math.abs

class BakeMasonryListTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val coreMasonry = CoreMasonryRule()

    @Test
    fun shortestColumnPlacementWithGapsDelegatesToCore() {
        val metrics = BakeListMetrics()
        metrics.setViewportExtent(400f)
        metrics.setFlags(masonryListFlags(columns = 2, dynamicHeight = true))
        metrics.setConfig(4, 100f, nextColumnGapDp = 8f, nextRowGapDp = 12f)

        val masonry = requireNotNull(metrics.masonryLayout)
        assertEquals(200f, masonry.columnWidthDp(408f), 0.01f)

        metrics.recordMeasuredExtent(0, 200f, 0f)
        metrics.recordMeasuredExtent(1, 120f, 0f)

        assertEquals(0f, masonry.itemLeftDp(0, 408f), 0.01f)
        assertEquals(0f, metrics.rowTopDp(0), 0.01f)
        assertEquals(208f, masonry.itemLeftDp(1, 408f), 0.01f)
        assertEquals(0f, metrics.rowTopDp(1), 0.01f)
        assertEquals(208f, masonry.itemLeftDp(2, 408f), 0.01f)
        assertEquals(132f, metrics.rowTopDp(2), 0.01f)

        metrics.recordMeasuredExtent(2, 60f, 0f)
        assertEquals(208f, masonry.itemLeftDp(3, 408f), 0.01f)
        assertEquals(204f, metrics.rowTopDp(3), 0.01f)
        assertTrue("masonry layout must delegate to BakeMasonryRule.core", coreMasonry.questions > 0)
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
        assertEquals(0f, masonry.itemLeftDp(2, 410f), 0.01f)
        assertEquals(110f, metrics.rowTopDp(2), 0.01f)

        metrics.recordMeasuredExtent(0, 220f, 0f)
        assertEquals(0f, masonry.itemLeftDp(2, 410f), 0.01f)
        assertEquals(230f, metrics.rowTopDp(2), 0.01f)
        assertEquals(210f, masonry.itemLeftDp(3, 410f), 0.01f)
        assertEquals(150f, metrics.rowTopDp(3), 0.01f)
    }

    @Test
    fun columnCountChangePreservesScrollAnchorAndReusesBandBuffers() {
        val metrics = BakeListMetrics()
        metrics.setViewportExtent(400f)
        metrics.setFlags(masonryListFlags(columns = 2, dynamicHeight = true))
        metrics.setConfig(60, 150f, nextColumnGapDp = 8f, nextRowGapDp = 8f)

        val masonry = requireNotNull(metrics.masonryLayout)
        val initialIdxBuf = masonry.bandIndices
        val initialFrameBuf = masonry.bandFrames
        val count1 = masonry.queryBand(0f, 400f, 408f)
        val count2 = masonry.queryBand(200f, 600f, 408f)
        assertTrue(count1 > 0 && count2 > 0)
        assertSame("steady-state band query must reuse index scratch buffer", initialIdxBuf, masonry.bandIndices)
        assertSame("steady-state band query must reuse frame scratch buffer", initialFrameBuf, masonry.bandFrames)

        val scroll2 = metrics.scrollOffsetForIndexDp(20)
        metrics.currentScrollOffsetDp = scroll2
        metrics.setFlags(masonryListFlags(columns = 3, dynamicHeight = true))

        assertTrue(abs(metrics.rowTopDp(20) - metrics.currentScrollOffsetDp) <= 1f)
    }

    @Test
    fun firstMeasurementMatchingTheEstimateConfirmsTheMasonryRow() {
        val metrics = BakeListMetrics()
        metrics.setFlags(masonryListFlags(columns = 2))
        metrics.setConfig(6, 100f)
        assertTrue(!metrics.isMeasured(0))
        if (!metrics.recordSameExtent(0, 100f)) metrics.recordMeasuredExtent(0, 100f)
        assertTrue(metrics.isMeasured(0))
        assertTrue(metrics.recordSameExtent(0, 100f))
    }
}
