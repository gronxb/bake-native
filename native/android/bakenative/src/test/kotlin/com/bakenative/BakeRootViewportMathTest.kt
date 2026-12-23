package com.bakenative

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeRootViewportMathTest {
    @Test
    fun effectiveSafeInsetsProtectSystemBarsUnlessHeaderTabFitsContentOrEdgeToEdge() {
        assertArrayEquals(
            intArrayOf(80, 24, 60, 16),
            computeEffectiveSafeInsetsPx(
                fitsContent = false,
                ignoresSafeArea = false,
                headerVisible = false,
                tabVisible = false,
                windowSafeTopPx = 80,
                windowSafeRightPx = 24,
                windowSafeBottomPx = 60,
                windowSafeLeftPx = 16,
            ),
        )
        assertArrayEquals(
            intArrayOf(0, 24, 0, 16),
            computeEffectiveSafeInsetsPx(
                fitsContent = false,
                ignoresSafeArea = false,
                headerVisible = true,
                tabVisible = true,
                windowSafeTopPx = 80,
                windowSafeRightPx = 24,
                windowSafeBottomPx = 60,
                windowSafeLeftPx = 16,
            ),
        )
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeEffectiveSafeInsetsPx(
                fitsContent = true,
                ignoresSafeArea = false,
                headerVisible = false,
                tabVisible = false,
                windowSafeTopPx = 80,
                windowSafeRightPx = 24,
                windowSafeBottomPx = 60,
                windowSafeLeftPx = 16,
            ),
        )
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeEffectiveSafeInsetsPx(
                fitsContent = false,
                ignoresSafeArea = true,
                headerVisible = false,
                tabVisible = false,
                windowSafeTopPx = 80,
                windowSafeRightPx = 24,
                windowSafeBottomPx = 60,
                windowSafeLeftPx = 16,
            ),
        )
    }

    @Test
    fun viewportSizePxSubtractsInsetsAndClampsAtZero() {
        assertEquals(940 to 2260, computeViewportSizePx(1080, 2400, intArrayOf(80, 92, 60, 48)))
        assertEquals(0 to 0, computeViewportSizePx(50, 40, intArrayOf(30, 30, 30, 30)))
    }

    @Test
    fun autoSafeAreaDpReturnsWindowInsetsOnlyWhenEdgeToEdgeAndUnset() {
        assertNull(computeAutoSafeAreaDp(true, false, true, 80, 0, 60, 0, 2f))
        assertNull(computeAutoSafeAreaDp(false, true, true, 80, 0, 60, 0, 2f))
        assertArrayEquals(
            floatArrayOf(0f, 0f, 0f, 0f),
            computeAutoSafeAreaDp(false, false, false, 80, 20, 60, 10, 2f),
            0.001f,
        )
        assertArrayEquals(
            floatArrayOf(40f, 10f, 30f, 5f),
            computeAutoSafeAreaDp(false, false, true, 80, 20, 60, 10, 2f),
            0.001f,
        )
    }

    @Test
    fun containerInsetBoundsClampNegativeOverhangsToZero() {
        assertArrayEquals(
            intArrayOf(100, 200, 180, 600),
            computeContainerInsetBounds(100, 200, 800, 1600, 1080, 2400),
        )
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeContainerInsetBounds(-10, -20, 1200, 2500, 1080, 2400),
        )
    }

    @Test
    fun fitsContentMeasuredHeightRespectsMeasureSpecModes() {
        assertEquals(500, computeFitsContentMeasuredHeightPx(false, 120f, 2f, MEASURE_MODE_AT_MOST, 500))
        assertEquals(500, computeFitsContentMeasuredHeightPx(true, 0f, 2f, MEASURE_MODE_AT_MOST, 500))
        assertEquals(500, computeFitsContentMeasuredHeightPx(true, 120f, 2f, MEASURE_MODE_EXACTLY, 500))
        assertEquals(240, computeFitsContentMeasuredHeightPx(true, 120f, 2f, MEASURE_MODE_AT_MOST, 500))
        assertEquals(200, computeFitsContentMeasuredHeightPx(true, 120f, 2f, MEASURE_MODE_AT_MOST, 200))
        assertEquals(240, computeFitsContentMeasuredHeightPx(true, 120f, 2f, MEASURE_MODE_UNSPECIFIED, 0))
        assertEquals(1, computeFitsContentMeasuredHeightPx(true, 0.1f, 1f, MEASURE_MODE_UNSPECIFIED, 0))
    }

    @Test
    fun viewportDpAndContentHeightChangeThreshold() {
        assertEquals(360f to 700f, computeViewportDp(720, 1400, 2f, fitsContent = false, measuredContentHeightDp = 900f))
        assertEquals(360f to 900f, computeViewportDp(720, 1400, 2f, fitsContent = true, measuredContentHeightDp = 900f))
        assertEquals(360f to 700f, computeViewportDp(720, 1400, 2f, fitsContent = true, measuredContentHeightDp = 400f))

        assertFalse(isContentHeightSignificantlyChanged(0f, 0f))
        assertFalse(isContentHeightSignificantlyChanged(100.4f, 100f))
        assertTrue(isContentHeightSignificantlyChanged(100.5f, 100f))
        assertTrue(isContentHeightSignificantlyChanged(99.4f, 100f))
    }

    @Test
    fun rootChildrenLayoutAccountsForSafeAreaOpaqueHeaderAndTabBar() {
        val res = computeRootChildrenLayout(
            RootChildrenLayoutInput(
                widthPx = 1080,
                heightPx = 2400,
                density = 2f,
                fitsContent = false,
                ignoresSafeArea = false,
                windowSafeTopPx = 80,
                windowSafeRightPx = 20,
                windowSafeBottomPx = 60,
                windowSafeLeftPx = 16,
                insetTopDp = 0f,
                insetBottomDp = 0f,
                headerVisible = true,
                headerDesiredHeightPx = 112,
                headerTransparent = false,
                inlineHeaderVisible = false,
                tabVisible = true,
                hostedTabVisible = false,
                tabDesiredHeightPx = 160,
            ),
        )
        assertEquals(16, res.effLeftPx)
        assertEquals(20, res.effRightPx)
        assertEquals(80, res.headerTopPadPx)
        assertEquals(192, res.headerTotalHeightPx)
        assertEquals(16, res.scrollLeftPx)
        assertEquals(192, res.scrollTopPx)
        assertEquals(1060, res.scrollRightPx)
        assertEquals(2400 - 220, res.scrollBottomPx)
        assertEquals(60, res.tabBottomPadPx)
        assertEquals(220, res.tabHeightPx)
    }

    @Test
    fun rootChildrenLayoutTransparentHeaderOverlaysScrollFromSafeTop() {
        val res = computeRootChildrenLayout(
            RootChildrenLayoutInput(
                widthPx = 1080,
                heightPx = 2000,
                density = 2f,
                fitsContent = false,
                ignoresSafeArea = false,
                windowSafeTopPx = 80,
                windowSafeRightPx = 0,
                windowSafeBottomPx = 50,
                windowSafeLeftPx = 0,
                insetTopDp = 0f,
                insetBottomDp = 0f,
                headerVisible = true,
                headerDesiredHeightPx = 0,
                headerTransparent = true,
                inlineHeaderVisible = false,
                tabVisible = false,
                hostedTabVisible = true,
                tabDesiredHeightPx = 0,
            ),
        )
        assertEquals(192, res.headerTotalHeightPx)
        assertEquals(0, res.scrollTopPx)
        assertEquals(2000, res.scrollBottomPx)
    }

    @Test
    fun hostedTabBarFrameTranslatesIntoHostCoordinates() {
        val frame = computeHostedTabBarFrame(
            rootW = 1080,
            rootH = 2400,
            ignoresSafeArea = false,
            windowSafeLeftPx = 12,
            windowSafeRightPx = 18,
            windowSafeBottomPx = 64,
            insetBottomDp = 10f,
            desiredHeightPx = 140,
            density = 2f,
            offsetFromRootX = 40,
            offsetFromRootY = 100,
            hostScrollX = 5,
            hostScrollY = 20,
        )
        assertNotNull(frame)
        assertEquals(-35, frame!!.left)
        assertEquals(2400 - 204 - 100 + 20, frame.top)
        assertEquals(-35 + 1080, frame.right)
        assertEquals(frame.top + 204, frame.bottom)
        assertEquals(64, frame.bottomPadPx)
        assertEquals(12, frame.effLeftPx)
        assertEquals(18, frame.effRightPx)
        assertNull(computeHostedTabBarFrame(0, 2400, false, 0, 0, 0, 0f, 100, 2f, 0, 0, 0, 0))
    }

    @Test
    fun pageHeaderTopPadRespectsSafeAreaProtection() {
        val protected = computePageHeaderTopPadPx(
            fitsContent = false,
            ignoresSafeArea = false,
            insetTopDp = 10f,
            windowSafeTopPx = 80,
            windowSafeLeftPx = 12,
            windowSafeRightPx = 16,
            density = 2f,
        )
        assertEquals(80, protected.headerTopPadPx)
        assertEquals(12, protected.effLeftPx)
        assertEquals(16, protected.effRightPx)

        val edgeToEdge = computePageHeaderTopPadPx(
            fitsContent = false,
            ignoresSafeArea = true,
            insetTopDp = 30f,
            windowSafeTopPx = 80,
            windowSafeLeftPx = 12,
            windowSafeRightPx = 16,
            density = 2f,
        )
        assertEquals(60, edgeToEdge.headerTopPadPx)
        assertEquals(0, edgeToEdge.effLeftPx)
        assertEquals(0, edgeToEdge.effRightPx)
    }

    @Test
    fun imeOverlapWindowAndDisplayFrameCalculationsClampToContentBounds() {
        assertEquals(
            240,
            computeImeOverlapWindowPx(
                targetHeightPx = 2000,
                effBottomInsetPx = 60,
                imeBottomInsetPx = 600,
                rootWindowHeightPx = 2400,
                targetWindowTopPx = 100,
            ),
        )
        assertEquals(0, computeImeOverlapWindowPx(2000, 60, 0, 2400, 100))
        assertEquals(
            300,
            computeImeOverlapDisplayFramePx(
                targetHeightPx = 2000,
                effBottomInsetPx = 0,
                visibleFrameHeightPx = 1800,
                visibleFrameBottomPx = 1800,
                targetWindowTopPx = 100,
            ),
        )
        assertEquals(0, computeImeOverlapDisplayFramePx(2000, 0, 0, 1800, 100))
    }

    @Test
    fun android10SplitScreenDoesNotSubtractScreenAndWindowCoordinates() {
        // Bottom split-screen window sits at screen y = 1200..2400 (window height = 1200).
        // A 600px keyboard leaves visible display frame bottom at screen y = 1800.
        assertEquals(
            600,
            computeImeOverlapDisplayFramePx(
                targetHeightPx = 1200,
                effBottomInsetPx = 0,
                visibleFrameHeightPx = 600,
                visibleFrameBottomPx = 1800,
                targetWindowTopPx = 0,
                targetScreenTopPx = 1200,
            ),
        )
        // Embedded card inside bottom split-screen window at window y = 100..900 (screen y = 1300..2100).
        assertEquals(
            300,
            computeImeOverlapDisplayFramePx(
                targetHeightPx = 800,
                effBottomInsetPx = 0,
                visibleFrameHeightPx = 600,
                visibleFrameBottomPx = 1800,
                targetWindowTopPx = 100,
                targetScreenTopPx = 1300,
            ),
        )
        // Embedded card above the keyboard inside bottom split-screen (window y = 50..500, screen y = 1250..1700).
        assertEquals(
            0,
            computeImeOverlapDisplayFramePx(
                targetHeightPx = 450,
                effBottomInsetPx = 0,
                visibleFrameHeightPx = 600,
                visibleFrameBottomPx = 1800,
                targetWindowTopPx = 50,
                targetScreenTopPx = 1250,
            ),
        )
        assertEquals(
            600,
            computeDisplayFrameImeHeightPx(
                rootWindowHeightPx = 1200,
                visibleFrameHeightPx = 600,
                visibleFrameBottomPx = 1800,
                targetWindowTopPx = 100,
                targetScreenTopPx = 1300,
            ),
        )

        val out = DoubleArray(4)
        computeImeWindowFrameDp(
            rootWindowWidthPx = 1080,
            rootWindowHeightPx = 1200,
            imeLeftPx = 80,
            imeRightPx = 40,
            imeBottomPx = 600,
            density = 2f,
            out = out,
        )
        assertArrayEquals(doubleArrayOf(40.0, 300.0, 480.0, 300.0), out, 0.001)
    }
}
