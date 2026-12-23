package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

class PageBackgroundTest {
    private val canvas = 0xFF7F7F7F.toInt()
    private val box = 0xFF102030.toInt()

    private fun pick(rootBg: Long, detected: Int?) = pageBackgroundArgb(rootBg.toInt(), { detected }, { canvas })

    /** The core has mixed it with the canvas. As it is, it would mix twice, with the host's views behind. */
    @Test
    fun aPartlyTransparentBackgroundIsPaintedAsTheCoreMixedIt() {
        for (rootBg in listOf(0xE6000000L, 0x80000000L, 0x1A000000L)) {
            assertEquals(canvas, pick(rootBg, null))
        }
    }

    @Test
    fun anOpaqueBackgroundIsPaintedAsItIs() {
        assertEquals(0xFF0B0E14.toInt(), pick(0xFF0B0E14, box))
    }

    @Test
    fun aBoxThatFillsThePageComesBeforeAFaintBackgroundAndTheCanvas() {
        assertEquals(box, pick(0, box))
        assertEquals(box, pick(0x1A000000, box))
        assertEquals(canvas, pick(0xE6000000, box))
        assertEquals(canvas, pick(0, null))
    }
}
