package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeAlphaLogicTest {
    @Test
    fun clampOpacityHandlesBoundsAndNonFinite() {
        assertEquals(0f, BakeAlphaLogic.clampOpacity(-0.5f), 0f)
        assertEquals(0.5f, BakeAlphaLogic.clampOpacity(0.5f), 0f)
        assertEquals(1f, BakeAlphaLogic.clampOpacity(1.5f), 0f)
        assertEquals(1f, BakeAlphaLogic.clampOpacity(Float.NaN), 0f)
        assertEquals(1f, BakeAlphaLogic.clampOpacity(Float.POSITIVE_INFINITY), 0f)
    }

    @Test
    fun zeroOpaqueAndClippedAreLeftToAndroid() {
        assertEquals(255, BakeAlphaLogic.nextGroupAlpha(0, overflowClip = false, hasActiveEffectsOverlay = false))
        assertEquals(255, BakeAlphaLogic.nextGroupAlpha(0, overflowClip = false, hasActiveEffectsOverlay = true))
        assertEquals(255, BakeAlphaLogic.nextGroupAlpha(255, overflowClip = false, hasActiveEffectsOverlay = false))
        assertEquals(255, BakeAlphaLogic.nextGroupAlpha(127, overflowClip = true, hasActiveEffectsOverlay = false))
        // Outside a byte: as invisible and as opaque.
        assertEquals(255, BakeAlphaLogic.nextGroupAlpha(-1, overflowClip = false, hasActiveEffectsOverlay = false))
        assertEquals(255, BakeAlphaLogic.nextGroupAlpha(256, overflowClip = false, hasActiveEffectsOverlay = false))
    }

    @Test
    fun translucentUnclippedOrWithEffectsIsBlendedByTheView() {
        assertEquals(127, BakeAlphaLogic.nextGroupAlpha(127, overflowClip = false, hasActiveEffectsOverlay = false))
        assertEquals(64, BakeAlphaLogic.nextGroupAlpha(64, overflowClip = true, hasActiveEffectsOverlay = true))
        assertEquals(1, BakeAlphaLogic.nextGroupAlpha(1, overflowClip = false, hasActiveEffectsOverlay = false))
        assertEquals(254, BakeAlphaLogic.nextGroupAlpha(254, overflowClip = false, hasActiveEffectsOverlay = false))
    }

    /** What the view sets after each change of its alpha, whatever its group alpha was before. */
    @Test
    fun theGroupAlphaAfterAChangeFollowsTheEffectiveAlpha() {
        fun after(viewAlpha: Float, transitionAlpha: Float = 1f) = BakeAlphaLogic.nextGroupAlpha(
            BakeAlphaLogic.effectiveAlphaByte(viewAlpha, transitionAlpha),
            overflowClip = false,
            hasActiveEffectsOverlay = false,
        )
        assertEquals(255, after(1f))
        assertEquals(127, after(0.5f))
        assertEquals(63, after(0.5f, transitionAlpha = 0.5f))
        assertEquals(255, after(0f))
    }

    @Test
    fun needsAlphaModeResyncOnlyTriggersForTranslucentModeSwitches() {
        assertTrue(BakeAlphaLogic.needsAlphaModeResync(false, true, false, false, 0.5f))
        assertTrue(BakeAlphaLogic.needsAlphaModeResync(false, false, false, true, 0.5f))
        assertFalse(BakeAlphaLogic.needsAlphaModeResync(false, true, false, false, 1f))
        assertFalse(BakeAlphaLogic.needsAlphaModeResync(false, true, false, false, 0f))
        assertFalse(BakeAlphaLogic.needsAlphaModeResync(false, false, false, false, 0.5f))
    }
}
