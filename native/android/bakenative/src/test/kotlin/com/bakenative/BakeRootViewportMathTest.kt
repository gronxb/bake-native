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
    fun clipSafeAreaInsetsMatchesOverlapWithSystemBarsAcrossPositions() {
        // Full-window root keeps all system bar insets.
        assertArrayEquals(
            intArrayOf(80, 24, 60, 16),
            computeClippedSafeAreaInsetsPx(80, 24, 60, 16, 0, 0, 1080, 2400, 1080, 2400),
        )
        // Card in the middle of the screen gets zero bar insets.
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeClippedSafeAreaInsetsPx(80, 24, 60, 16, 100, 300, 880, 400, 1080, 2400),
        )
        // Card touching only the top bar gets only the overlapping top portion.
        assertArrayEquals(
            intArrayOf(60, 0, 0, 0),
            computeClippedSafeAreaInsetsPx(80, 0, 60, 0, 0, 20, 1080, 400, 1080, 2400),
        )
        // Card touching only the bottom bar gets only the overlapping bottom portion.
        assertArrayEquals(
            intArrayOf(0, 0, 40, 0),
            computeClippedSafeAreaInsetsPx(80, 0, 60, 0, 0, 2020, 1080, 360, 1080, 2400),
        )
        // Card scrolled partially past the top edge never exceeds the bar height.
        assertArrayEquals(
            intArrayOf(80, 0, 0, 0),
            computeClippedSafeAreaInsetsPx(80, 0, 60, 0, 0, -20, 1080, 400, 1080, 2400),
        )
        // Card scrolled completely above or below the window gets zero insets.
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeClippedSafeAreaInsetsPx(80, 0, 60, 0, 0, -500, 1080, 400, 1080, 2400),
        )
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeClippedSafeAreaInsetsPx(80, 0, 60, 0, 0, 2500, 1080, 400, 1080, 2400),
        )
        // Landscape side cutouts clip horizontally too.
        assertArrayEquals(
            intArrayOf(0, 15, 0, 30),
            computeClippedSafeAreaInsetsPx(0, 40, 0, 80, 50, 100, 2325, 800, 2400, 1080),
        )
        // Before layout (zero view or root size), raw insets are preserved until layout runs.
        assertArrayEquals(
            intArrayOf(80, 0, 60, 0),
            computeClippedSafeAreaInsetsPx(80, 0, 60, 0, 0, 0, 0, 0, 1080, 2400),
        )
    }

    @Test
    fun explicitSafeAreaInsetsOverrideWindowBarSpaceInViewportAndLayout() {
        assertArrayEquals(
            intArrayOf(0, 0, 0, 0),
            computeEffectiveSafeInsetsPx(
                fitsContent = false,
                ignoresSafeArea = false,
                headerVisible = false,
                tabVisible = false,
                windowSafeTopPx = 80,
                windowSafeRightPx = 24,
                windowSafeBottomPx = 60,
                windowSafeLeftPx = 16,
                hasExplicitSafeAreaInsets = true,
            ),
        )

        // setSafeAreaInsets(0, 0, 0, 0) removes all window safe-area space from scroll, header, and tab bar.
        val zeroed = computeRootChildrenLayout(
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
                hasExplicitSafeAreaInsets = true,
            ),
        )
        assertEquals(0, zeroed.effLeftPx)
        assertEquals(0, zeroed.effRightPx)
        assertEquals(0, zeroed.headerTopPadPx)
        assertEquals(112, zeroed.headerTotalHeightPx)
        assertEquals(0, zeroed.scrollLeftPx)
        assertEquals(112, zeroed.scrollTopPx)
        assertEquals(1080, zeroed.scrollRightPx)
        assertEquals(2400 - 160, zeroed.scrollBottomPx)
        assertEquals(0, zeroed.tabBottomPadPx)
        assertEquals(160, zeroed.tabHeightPx)

        // Explicit non-zero insets pad chrome without shrinking scroll by stale window bars.
        val custom = computePageHeaderTopPadPx(
            fitsContent = false,
            ignoresSafeArea = false,
            insetTopDp = 12f,
            windowSafeTopPx = 80,
            windowSafeLeftPx = 20,
            windowSafeRightPx = 20,
            density = 2f,
            hasExplicitSafeAreaInsets = true,
            insetLeftDp = 4f,
            insetRightDp = 6f,
        )
        assertEquals(24, custom.headerTopPadPx)
        assertEquals(8, custom.effLeftPx)
        assertEquals(12, custom.effRightPx)

        val hostedTab = computeHostedTabBarFrame(
            rootW = 1080,
            rootH = 2400,
            ignoresSafeArea = false,
            windowSafeLeftPx = 20,
            windowSafeRightPx = 20,
            windowSafeBottomPx = 64,
            insetBottomDp = 0f,
            desiredHeightPx = 140,
            density = 2f,
            offsetFromRootX = 0,
            offsetFromRootY = 0,
            hostScrollX = 0,
            hostScrollY = 0,
            hasExplicitSafeAreaInsets = true,
        )
        assertNotNull(hostedTab)
        assertEquals(0, hostedTab!!.bottomPadPx)
        assertEquals(0, hostedTab.effLeftPx)
        assertEquals(0, hostedTab.effRightPx)
    }

    @Test
    fun screenSizeAndUsableLayoutSizeHelpers() {
        assertEquals(
            (1080.0 / 2.625) to (2400.0 / 2.625),
            computeScreenSizeDp(1080, 2400, 1080, 2274, 2.625f),
        )
        assertEquals(
            360.0 to 780.0,
            computeScreenSizeDp(0, 0, 720, 1560, 2f),
        )
        assertNull(computeScreenSizeDp(0, 0, 0, 0, 2f))
        assertNull(computeScreenSizeDp(1080, 2400, 1080, 2400, 0f))

        assertFalse(hasUsableLayoutSize(0, 400, fitsContent = false))
        assertFalse(hasUsableLayoutSize(400, 0, fitsContent = false))
        assertTrue(hasUsableLayoutSize(400, 0, fitsContent = true))
        assertTrue(hasUsableLayoutSize(400, 200, fitsContent = false))

        assertFalse(hasUsableInitialSizeDp(0f, 0f, fitsContent = false))
        assertFalse(hasUsableInitialSizeDp(320f, 0f, fitsContent = false))
        assertTrue(hasUsableInitialSizeDp(320f, 0f, fitsContent = true))
        assertTrue(hasUsableInitialSizeDp(320f, 200f, fitsContent = false))
    }

    @Test
    fun safeAreaClipStatePreventsReEntrancyDuringScrollUpdates() {
        val state = BakeSafeAreaClipState()
        state.setRawInsets(topPx = 80, rightPx = 0, bottomPx = 60, leftPx = 0)
        state.recomputeClipped(0, 200, 1080, 400, 1080, 2400)
        assertEquals(0, state.clippedTopPx)

        var callbacks = 0
        var reentrantReturned = true
        var reentrantReadCalled = false
        val changed = state.onAncestorScroll(
            fitsContent = false,
            viewWidth = 1080,
            viewHeight = 400,
            rootWidth = 1080,
            rootHeight = 2400,
            readLocationInWindow = { out ->
                out[0] = 0
                out[1] = 20
            },
            onSafeAreaChanged = {
                callbacks++
                assertTrue(state.updatingSafeAreaFromScroll)
                reentrantReturned = state.onAncestorScroll(
                    fitsContent = false,
                    viewWidth = 1080,
                    viewHeight = 400,
                    rootWidth = 1080,
                    rootHeight = 2400,
                    readLocationInWindow = { out ->
                        reentrantReadCalled = true
                        out[0] = 0
                        out[1] = 0
                    },
                    onSafeAreaChanged = { callbacks++ },
                )
            },
        )
        assertTrue(changed)
        assertEquals(1, callbacks)
        assertEquals(60, state.clippedTopPx)
        assertFalse(reentrantReturned)
        assertFalse(reentrantReadCalled)
        assertFalse(state.updatingSafeAreaFromScroll)

        // Guard resets cleanly even if the callback throws.
        try {
            state.onAncestorScroll(
                fitsContent = false,
                viewWidth = 1080,
                viewHeight = 400,
                rootWidth = 1080,
                rootHeight = 2400,
                readLocationInWindow = { out ->
                    out[0] = 0
                    out[1] = 0
                },
                onSafeAreaChanged = { throw IllegalStateException("boom") },
            )
        } catch (_: IllegalStateException) {
            // expected
        }
        assertFalse(state.updatingSafeAreaFromScroll)
        assertEquals(80, state.clippedTopPx)
    }

    @Test
    fun deferredLoadWarningHelpersGateOnDebugBuildAndFormatActionableMessage() {
        assertEquals(2_000L, DEFERRED_LOAD_WARNING_DELAY_MS)
        assertEquals("chat", buildDeferredLoadLabel("chat", null))
        assertEquals("chat (screen=inbox)", buildDeferredLoadLabel("chat", "inbox"))
        assertEquals("bundle", buildDeferredLoadLabel("   ", ""))

        assertFalse(shouldScheduleDeferredLoadWarning(isDebugBuild = false, hasPendingDeferredLoad = true, widthPx = 0, heightPx = 0, fitsContent = false))
        assertFalse(shouldScheduleDeferredLoadWarning(isDebugBuild = true, hasPendingDeferredLoad = false, widthPx = 0, heightPx = 0, fitsContent = false))
        assertFalse(shouldScheduleDeferredLoadWarning(isDebugBuild = true, hasPendingDeferredLoad = true, widthPx = 320, heightPx = 200, fitsContent = false))
        assertFalse(shouldScheduleDeferredLoadWarning(isDebugBuild = true, hasPendingDeferredLoad = true, widthPx = 320, heightPx = 0, fitsContent = true))
        assertTrue(shouldScheduleDeferredLoadWarning(isDebugBuild = true, hasPendingDeferredLoad = true, widthPx = 0, heightPx = 0, fitsContent = false))
        assertTrue(shouldScheduleDeferredLoadWarning(isDebugBuild = true, hasPendingDeferredLoad = true, widthPx = 320, heightPx = 0, fitsContent = false))

        val msg = formatDeferredLoadWarning("cards/chat", 0, 0, fitsContent = false)
        assertTrue(msg.contains("cards/chat"))
        assertTrue(msg.contains("0x0px"))
        assertTrue(msg.contains("2000ms"))
    }
}
