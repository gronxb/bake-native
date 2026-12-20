package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class BakeImageLayoutMathTest {
    @Test
    fun imageClipUsesContentInsetsPerAxisWithoutChangingOuterCorners() {
        val outer = floatArrayOf(16f, 16f, 8f, 7f, 1f, 2f, 3f, 9f)
        val clip = FloatArray(8)
        BakeImageLayoutMath.contentRadii(outer, 5f, 4f, 3f, 2f, clip)
        org.junit.Assert.assertArrayEquals(floatArrayOf(11f, 12f, 5f, 3f, 0f, 0f, 0f, 7f), clip, 0f)
        BakeImageLayoutMath.contentRadii(outer, 5f, 5f, 5f, 5f, clip)
        org.junit.Assert.assertArrayEquals(floatArrayOf(11f, 11f, 3f, 2f, 0f, 0f, 0f, 4f), clip, 0f)
    }


    @Test
    fun selectScaleModeUsesHardwareFastPathsOnlyWhenApplicable() {
        assertEquals(
            BakeImageScaleMode.CENTER_CROP,
            BakeImageLayoutMath.selectScaleMode(false, 0, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f),
        )
        assertEquals(
            BakeImageScaleMode.FIT_XY,
            BakeImageLayoutMath.selectScaleMode(false, 2, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f),
        )
        assertEquals(
            BakeImageScaleMode.MATRIX,
            BakeImageLayoutMath.selectScaleMode(true, 0, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f),
        )
        assertEquals(
            BakeImageScaleMode.MATRIX,
            BakeImageLayoutMath.selectScaleMode(false, 0, 0f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f),
        )
        assertEquals(
            BakeImageScaleMode.MATRIX,
            BakeImageLayoutMath.selectScaleMode(false, 2, 0.5f, 0f, 0.5f, 0f, 4f, 0f, 0f, 0f),
        )
        assertEquals(
            BakeImageScaleMode.MATRIX,
            BakeImageLayoutMath.selectScaleMode(false, 1, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f),
        )
    }

    @Test
    fun computeObjectFitDrawnSizeHandlesAllModes() {
        // Container 200x100 px, natural 50x50 dp at density 2 -> 100x100 px
        // cover (0): scale = max(2, 1) = 2 -> 200x200
        assertEquals(200f to 200f, BakeImageLayoutMath.computeObjectFitDrawnSize(0, 200f, 100f, 50f, 50f, 2f))
        // contain (1): scale = min(2, 1) = 1 -> 100x100
        assertEquals(100f to 100f, BakeImageLayoutMath.computeObjectFitDrawnSize(1, 200f, 100f, 50f, 50f, 2f))
        // fill (2): 200x100
        assertEquals(200f to 100f, BakeImageLayoutMath.computeObjectFitDrawnSize(2, 200f, 100f, 50f, 50f, 2f))
        // none (3): 100x100
        assertEquals(100f to 100f, BakeImageLayoutMath.computeObjectFitDrawnSize(3, 200f, 100f, 50f, 50f, 2f))
        // scale-down (4): when smaller than container keeps natural (100x100)
        assertEquals(100f to 100f, BakeImageLayoutMath.computeObjectFitDrawnSize(4, 200f, 100f, 50f, 50f, 2f))
        // scale-down (4): when larger than container shrinks to fit (50x50)
        assertEquals(50f to 50f, BakeImageLayoutMath.computeObjectFitDrawnSize(4, 50f, 80f, 50f, 50f, 2f))
    }

    @Test
    fun computeObjectFitTransformComputesScaleAndPositionedTranslation() {
        val t = BakeImageLayoutMath.computeObjectFitTransform(
            objectFit = 1, // contain
            viewW = 220f, viewH = 120f,
            bmpW = 100f, bmpH = 100f,
            natWDp = 50f, natHDp = 50f,
            posXPct = 0.5f, posXPx = 5f,
            posYPct = 1f, posYPx = -2f,
            insetTopPx = 10f, insetRightPx = 10f, insetBottomPx = 10f, insetLeftPx = 10f,
            density = 2f,
        )
        assertNotNull(t)
        // cw = 200, ch = 100, drawn = 100x100 -> scaleX=1, scaleY=1
        assertEquals(1f, t!!.scaleX, 1e-4f)
        assertEquals(1f, t.scaleY, 1e-4f)
        // dx = 10 + (200 - 100) * 0.5 + 5 * 2 = 70
        assertEquals(70f, t.tx, 1e-4f)
        // dy = 10 + (100 - 100) * 1.0 + (-2) * 2 = 6
        assertEquals(6f, t.ty, 1e-4f)

        assertNull(
            BakeImageLayoutMath.computeObjectFitTransform(
                0, 100f, 100f, 0f, 100f, 50f, 50f, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f, 1f,
            )
        )
    }

    @Test
    fun cacheKeyAndBundledCandidatePathsAreStable() {
        assertEquals("app|/tmp/b|hero.png", BakeImageLayoutMath.imageCacheKey("app", "/tmp/b", "hero.png"))
        assertEquals("||hero.png", BakeImageLayoutMath.imageCacheKey(null, null, "hero.png"))

        assertEquals(listOf("assets/a.png", "a.png"), BakeImageLayoutMath.bundledFileCandidates("a.png"))
        assertEquals(listOf("assets/a.png"), BakeImageLayoutMath.bundledFileCandidates("assets/a.png"))

        assertEquals(
            listOf("bundle/assets/a.png", "bundle/a.png", "assets/a.png", "a.png"),
            BakeImageLayoutMath.bundledAssetCandidates("a.png", "bundle/"),
        )
        assertEquals(
            listOf("bundle/assets/a.png", "assets/a.png"),
            BakeImageLayoutMath.bundledAssetCandidates("assets/a.png", "bundle"),
        )
    }
}
