package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
    fun resolveOnSetAlphaDelegatesZeroOpaqueAndClippedToRenderNode() {
        val zero = BakeAlphaLogic.resolveOnSetAlpha(0, 127, overflowClip = false, hasActiveEffectsOverlay = false)
        assertEquals(BakeAlphaMode.RENDER_NODE, zero.mode)
        assertEquals(255, zero.nextGroupAlpha)
        assertFalse(zero.handledByView)
        assertTrue(zero.needsInvalidation)

        val zeroWithEffects = BakeAlphaLogic.resolveOnSetAlpha(0, 127, overflowClip = false, hasActiveEffectsOverlay = true)
        assertEquals(BakeAlphaMode.RENDER_NODE, zeroWithEffects.mode)
        assertEquals(255, zeroWithEffects.nextGroupAlpha)
        assertFalse(zeroWithEffects.handledByView)

        val opaque = BakeAlphaLogic.resolveOnSetAlpha(255, 127, overflowClip = false, hasActiveEffectsOverlay = false)
        assertEquals(BakeAlphaMode.RENDER_NODE, opaque.mode)
        assertEquals(255, opaque.nextGroupAlpha)
        assertFalse(opaque.handledByView)
        assertTrue(opaque.needsInvalidation)

        val clipped = BakeAlphaLogic.resolveOnSetAlpha(127, 255, overflowClip = true, hasActiveEffectsOverlay = false)
        assertEquals(BakeAlphaMode.RENDER_NODE, clipped.mode)
        assertEquals(255, clipped.nextGroupAlpha)
        assertFalse(clipped.handledByView)
        assertFalse(clipped.needsInvalidation)
    }

    @Test
    fun resolveOnSetAlphaUsesGroupLayerForTranslucentUnclippedOrEffectsOverlay() {
        val unclipped = BakeAlphaLogic.resolveOnSetAlpha(127, 255, overflowClip = false, hasActiveEffectsOverlay = false)
        assertEquals(BakeAlphaMode.GROUP_LAYER, unclipped.mode)
        assertEquals(127, unclipped.nextGroupAlpha)
        assertTrue(unclipped.handledByView)
        assertTrue(unclipped.needsInvalidation)

        val clippedEffects = BakeAlphaLogic.resolveOnSetAlpha(64, 255, overflowClip = true, hasActiveEffectsOverlay = true)
        assertEquals(BakeAlphaMode.GROUP_LAYER, clippedEffects.mode)
        assertEquals(64, clippedEffects.nextGroupAlpha)
        assertTrue(clippedEffects.handledByView)
        assertTrue(clippedEffects.needsInvalidation)

        val unchanged = BakeAlphaLogic.resolveOnSetAlpha(127, 127, overflowClip = false, hasActiveEffectsOverlay = false)
        assertFalse(unchanged.needsInvalidation)
        assertTrue(unchanged.handledByView)
    }

    @Test
    fun resolvePostAlphaSyncResetsStaleGroupAlphaWhenReturningToOpaque() {
        val toOpaque = BakeAlphaLogic.resolvePostAlphaSync(
            viewAlpha = 1f,
            transitionAlpha = 1f,
            currentGroupAlpha = 127,
            overflowClip = false,
            hasActiveEffectsOverlay = false,
        )
        assertNotNull(toOpaque)
        assertEquals(BakeAlphaMode.RENDER_NODE, toOpaque!!.mode)
        assertEquals(255, toOpaque.nextGroupAlpha)
        assertTrue(toOpaque.needsInvalidation)

        val alreadyOpaque = BakeAlphaLogic.resolvePostAlphaSync(
            viewAlpha = 1f,
            transitionAlpha = 1f,
            currentGroupAlpha = 255,
            overflowClip = false,
            hasActiveEffectsOverlay = false,
        )
        assertNull(alreadyOpaque)

        val matchingHalf = BakeAlphaLogic.resolvePostAlphaSync(
            viewAlpha = 0.5f,
            transitionAlpha = 1f,
            currentGroupAlpha = 127,
            overflowClip = false,
            hasActiveEffectsOverlay = false,
        )
        assertNull(matchingHalf)

        val staleHalf = BakeAlphaLogic.resolvePostAlphaSync(
            viewAlpha = 0.5f,
            transitionAlpha = 1f,
            currentGroupAlpha = 63,
            overflowClip = false,
            hasActiveEffectsOverlay = false,
        )
        assertNotNull(staleHalf)
        assertEquals(127, staleHalf!!.nextGroupAlpha)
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
