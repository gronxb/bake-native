package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListInsetsTest {
    private val insets = BakeListInsets().apply { set(20f, 32f, 40f, 16f) }

    private fun padding(leadDp: Float, horizontal: Boolean, density: Float): List<Int> {
        var result = emptyList<Int>()
        insets.padding(leadDp, horizontal, density) { l, t, r, b -> result = listOf(l, t, r, b) }
        return result
    }

    @Test
    fun onlyAChangeIsAChange() {
        assertFalse(insets.set(20f, 32f, 40f, 16f))
        assertTrue(insets.set(20f, 32f, 40f, 17f))
    }

    @Test
    fun theLeadTakesThePlaceOfTheStartInset() {
        assertEquals(listOf(16, 60, 32, 40), padding(60f, horizontal = false, density = 1f))
        assertEquals(listOf(60, 20, 32, 40), padding(60f, horizontal = true, density = 1f))
        assertEquals("rounded to whole pixels", listOf(42, 53, 84, 105), padding(20f, horizontal = false, density = 2.625f))
    }

    @Test
    fun theMetricsGetTheTwoSidesAlongTheScroll() {
        val metrics = BakeListMetrics()
        insets.setAlong(metrics, horizontal = false)
        assertEquals(20f to 40f, metrics.startInsetDp to metrics.endInsetDp)
        insets.setAlong(metrics, horizontal = true)
        assertEquals(16f to 32f, metrics.startInsetDp to metrics.endInsetDp)
    }
}
