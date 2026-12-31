package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class BakeListVisibilityTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val coreMasonry = CoreMasonryRule()

    private val metrics = BakeListMetrics()
    private var ready = true
    private val tasks = ArrayDeque<Runnable>()
    private val sent = mutableListOf<String>()
    private val report = BakeListVisibility(metrics, { ready }, { tasks.addLast(it) }).apply {
        send = { sent.add(it) }
    }

    private fun flush() {
        report.changed()
        tasks.removeFirst().run()
    }

    @Test
    fun waitsForListenerAndViewportAndCancelsPendingDelivery() {
        metrics.setConfig(2, 60f)
        report.changed()
        assertTrue(tasks.isEmpty())
        report.enabled = true
        flush()
        assertTrue(sent.isEmpty())
        metrics.setViewportExtent(120f)
        ready = false
        report.changed()
        assertTrue(tasks.isEmpty())
        ready = true
        report.changed()
        report.send = null
        tasks.removeFirst().run()
        assertTrue(sent.isEmpty())
        report.send = { sent.add(it) }
        flush()
        report.enabled = false
        report.enabled = true
        flush()
        assertEquals(listOf("{\"indices\":[0,1]}", "{\"indices\":[0,1]}"), sent)
    }

    @Test
    fun exactEdgesFractionalScrollAndEmptyData() {
        metrics.setViewportExtent(120f)
        metrics.setConfig(20, 60f)
        report.enabled = true
        flush()
        for (offset in listOf(0.5f, 10f, 60f)) {
            metrics.currentScrollOffsetDp = offset
            flush()
        }
        metrics.setConfig(0, 60f)
        flush()
        assertEquals(
            listOf("{\"indices\":[0,1]}", "{\"indices\":[0,1,2]}", "{\"indices\":[1,2]}", "{\"indices\":[]}"),
            sent,
        )
    }

    @Test
    fun skipsCollapsedRowsAndReturnsDataOrderWhenInverted() {
        metrics.setFlags(LIST_FLAG_INVERTED or LIST_FLAG_DYNAMIC_HEIGHT)
        metrics.setViewportExtent(120f)
        metrics.setConfig(4, 60f)
        metrics.recordMeasuredExtent(1, 0f, 0f)
        metrics.currentScrollOffsetDp = metrics.maxScrollDp()
        report.enabled = true
        flush()
        assertEquals(listOf("{\"indices\":[0,2]}"), sent)
    }

    @Test
    fun masonryMeasurementChangesSetWithoutScrollAndReentryDoesNotRepeat() {
        metrics.setViewportExtent(120f)
        metrics.setFlags(masonryListFlags(columns = 2))
        metrics.setConfig(8, 60f)
        for (row in 0 until 8) metrics.recordMeasuredExtent(row, 60f, 0f)
        report.send = {
            sent.add(it)
            report.changed()
        }
        report.enabled = true
        flush()
        metrics.recordMeasuredExtent(0, 150f, 0f)
        flush()
        flush()
        assertTrue(tasks.isEmpty())
        assertEquals(listOf("{\"indices\":[0,1,2,3]}", "{\"indices\":[0,1,3]}"), sent)
    }
}
