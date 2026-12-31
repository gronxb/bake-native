package com.bakenative

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeRootGeometryLogicTest {
    @Test
    fun enrichLayoutDumpJsonUpdatesMetricsStripsPointersAndSetsSource() {
        val raw = """
            {
              "nodes": [
                {"id": "t1", "node_ptr": 100, "text_node_ptr": 101, "lines": 2, "rect": [162.609375, 61, 64.796875, 34]},
                {"id": "t0", "node_ptr": 200, "lines": null},
                {"id": "detached", "node_ptr": 300}
              ]
            }
        """.trimIndent()
        val out = JSONObject(
            enrichLayoutDumpJson(raw) { ptr, textPtr ->
                when (ptr) {
                    100L -> {
                        assertEquals(101L, textPtr)
                        DumpNodeViewMetrics(onScreen = true, dumpFontFamily = "Inter", drawnLines = 3)
                    }
                    200L -> DumpNodeViewMetrics(onScreen = false, dumpFontFamily = "Mono", coreLines = true)
                    else -> null
                }
            },
        )
        assertEquals("android", out.getString("source"))
        val nodes = out.getJSONArray("nodes")
        val n0 = nodes.getJSONObject(0)
        assertFalse(n0.has("node_ptr"))
        assertFalse(n0.has("text_node_ptr"))
        val rect = n0.getJSONArray("rect")
        assertFalse(rect.getDouble(0) == 163.0)
        assertArrayEquals(
            doubleArrayOf(162.609375, 61.0, 64.796875, 34.0),
            DoubleArray(4) { rect.getDouble(it) },
            0.0,
        )
        assertTrue(n0.getBoolean("onScreen"))
        assertEquals(2, n0.getInt("lines"))
        assertEquals(3, n0.getInt("drawnLines"))
        assertFalse(n0.has("coreLines"))
        assertEquals("Inter", n0.getString("font"))

        val n1 = nodes.getJSONObject(1)
        assertFalse(n1.getBoolean("onScreen"))
        assertTrue(n1.has("lines") && n1.isNull("lines"))
        assertEquals("Mono", n1.getString("font"))
        assertFalse(n1.has("drawnLines"))
        assertTrue(n1.getBoolean("coreLines"))

        val n2 = nodes.getJSONObject(2)
        assertFalse(n2.has("node_ptr"))
        assertFalse(n2.has("rect"))
    }

    @Test
    fun enrichLayoutDumpJsonKeepsTheErrorOfAFailedLineCount() {
        val raw = """{"nodes": [{"path": "0", "node_ptr": 100, "linesError": "no line height"}]}"""
        val out = JSONObject(
            enrichLayoutDumpJson(raw) { _, _ -> DumpNodeViewMetrics(onScreen = true, dumpFontFamily = "Inter") },
        )
        val node = out.getJSONArray("nodes").getJSONObject(0)
        assertEquals("no line height", node.getString("linesError"))
        assertFalse(node.has("lines"))
    }

    @Test
    fun darkLuminanceUsesRec709Weights() {
        assertTrue(isDarkLuminance(0xFF000000.toInt()))
        assertTrue(isDarkLuminance(0xFF1A1A2E.toInt()))
        assertFalse(isDarkLuminance(0xFFFFFFFF.toInt()))
        assertFalse(isDarkLuminance(0xFFF5F5F5.toInt()))
    }

    @Test
    fun fixedScrimCandidateMatchesSemiTransparentDarkFullViewportOnly() {
        val darkScrim = (26 shl 24) or 0x000000
        // Matches full viewport fixed dark scrim
        val matched = evaluateFixedScrimCandidate(400, 800, 400, 800, true, darkScrim, 1f, false)
        assertNotNull(matched)
        assertEquals(26, (matched!! ushr 24) and 0xFF)

        // Small toast rejected
        assertNull(evaluateFixedScrimCandidate(360, 60, 400, 800, true, darkScrim, 1f, false))
        // Non-fixed tall container (> 1.15 * vpH) rejected
        assertNull(evaluateFixedScrimCandidate(400, 1000, 400, 800, false, darkScrim, 1f, false))
        // Opaque black rejected even with allowZeroAlpha = true
        assertNull(evaluateFixedScrimCandidate(400, 800, 400, 800, true, 0xFF000000.toInt(), 1f, true))
        // Bright translucent white rejected
        val lightScrim = (128 shl 24) or 0xFFFFFF
        assertNull(evaluateFixedScrimCandidate(400, 800, 400, 800, true, lightScrim, 1f, false))

        // Zero-alpha fixed scrim during active motion matches with alpha 0
        assertNull(evaluateFixedScrimCandidate(400, 800, 400, 800, true, darkScrim, 0f, false))
        val fading = evaluateFixedScrimCandidate(400, 800, 400, 800, true, darkScrim, 0f, true)
        assertNotNull(fading)
        assertEquals(0, (fading!! ushr 24) and 0xFF)

        // Inherited alpha 0.5 on 128-alpha scrim produces 64
        val half = evaluateFixedScrimCandidate(400, 800, 400, 800, true, (128 shl 24), 0.5f, false)
        assertNotNull(half)
        assertEquals(64, (half!! ushr 24) and 0xFF)
    }

    @Test
    fun shouldPaintOuterScrimOnlyWhenRootLeavesOuterBand() {
        assertFalse(shouldPaintOuterScrim(0, 0, 1080, 2400, 1080, 2400))
        assertFalse(shouldPaintOuterScrim(0, 0, 1080, 2400, 0, 2400))
        // Bars of 160 above and 64 below; a page may start under either one.
        fun paints(l: Int, t: Int, r: Int, b: Int) =
            shouldPaintOuterScrim(l, t, r, b, 1080, 2400, freeL = 0, freeT = 160, freeR = 1080, freeB = 2336)
        assertTrue(paints(0, 160, 1080, 2336))
        assertTrue(paints(0, 160, 1080, 2400))
        assertTrue(paints(0, 0, 1080, 2336))
        assertTrue("rounding", paints(1, 161, 1079, 2335))
    }

    @Test
    fun theFreeAreaEndsAtTheKeyboardOnlyForAPageThatDoes() {
        assertEquals("no keyboard", 2336, bottomFreeOfBars(2400, bar = 64, keyboard = 0, rootB = 2400))
        assertEquals("page made shorter", 1500, bottomFreeOfBars(2400, bar = 64, keyboard = 900, rootB = 1500))
        assertEquals("card under the keyboard", 2336, bottomFreeOfBars(2400, bar = 64, keyboard = 900, rootB = 1800))
        assertEquals("card above the keyboard", 2336, bottomFreeOfBars(2400, bar = 64, keyboard = 900, rootB = 1200))
    }

    @Test
    fun shouldPaintOuterScrimNeverForACard() {
        fun paints(l: Int, t: Int, r: Int, b: Int) =
            shouldPaintOuterScrim(l, t, r, b, 1080, 2400, freeL = 0, freeT = 160, freeR = 1080, freeB = 2336)
        assertFalse("offset", paints(48, 300, 1032, 900))
        assertFalse("full width", paints(0, 300, 1080, 900))
        assertFalse("from the top bar", paints(0, 160, 1080, 900))
        assertFalse("down to the bottom", paints(0, 300, 1080, 2400))
        assertFalse("full height", paints(48, 0, 1032, 2400))
        assertFalse("nothing is free", shouldPaintOuterScrim(0, 0, 100, 100, 1080, 2400, 0, 0, 0, 0))
    }

    @Test
    fun tapOutsideTrackerDistinguishesTapFromDragAndChecksRectBounds() {
        val tracker = BakeTapOutsideTracker(touchSlopPx = 12)
        tracker.onDown(100f, 200f)
        assertFalse(tracker.onMove(108f, 210f))
        assertTrue(tracker.consumeWasTap())

        tracker.onDown(100f, 200f)
        assertTrue(tracker.onMove(120f, 200f))
        assertTrue(tracker.moved)
        assertFalse(tracker.consumeWasTap())
        assertFalse(tracker.moved)

        tracker.onDown(100f, 200f)
        tracker.onMove(100f, 250f)
        tracker.onCancel()
        assertFalse(tracker.moved)

        assertTrue(BakeTapOutsideTracker.isPointInsideRect(50f, 60f, 50, 60, 100, 40))
        assertTrue(BakeTapOutsideTracker.isPointInsideRect(150f, 100f, 50, 60, 100, 40))
        assertFalse(BakeTapOutsideTracker.isPointInsideRect(49.9f, 60f, 50, 60, 100, 40))
        assertFalse(BakeTapOutsideTracker.isPointInsideRect(50f, 100.1f, 50, 60, 100, 40))
    }
}
