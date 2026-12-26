package com.bakenative

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeHitTestLogicTest {
    private fun BakeHitTestLogic.hasNonUniformZ(zValues: FloatArray): Boolean {
        val order = reversePaintOrderIndices(zValues)
        return order.size > 1 && zValues[order.first()] > zValues[order.last()]
    }

    @Test
    fun isPointInBoxChecksHalfOpenBoundsAndEmptySize() {
        assertTrue(BakeHitTestLogic.isPointInBox(0f, 0f, 100, 40))
        assertTrue(BakeHitTestLogic.isPointInBox(99.9f, 39.9f, 100, 40))
        assertFalse(BakeHitTestLogic.isPointInBox(-0.1f, 10f, 100, 40))
        assertFalse(BakeHitTestLogic.isPointInBox(10f, -0.1f, 100, 40))
        assertFalse(BakeHitTestLogic.isPointInBox(100f, 10f, 100, 40))
        assertFalse(BakeHitTestLogic.isPointInBox(10f, 40f, 100, 40))
        assertFalse(BakeHitTestLogic.isPointInBox(0f, 0f, 0, 40))
        assertFalse(BakeHitTestLogic.isPointInBox(0f, 0f, 100, 0))
    }

    @Test
    fun aBorderEndsAtItsInnerEdgeOnEachSide() {
        fun inside(x: Float, y: Float) =
            BakeHitTestLogic.isInsideBorder(x, y, 100, 40, left = 1f, top = 2f, right = 3f, bottom = 4f)
        assertTrue(inside(1f, 2f))
        assertTrue(inside(96.9f, 35.9f))
        assertFalse(inside(0.9f, 20f))
        assertFalse(inside(50f, 1.9f))
        assertFalse(inside(97f, 20f))
        assertFalse(inside(50f, 36f))
    }

    @Test
    fun reversePaintOrderSortsDescendingByZAndPreservesReverseIndexOrderForTies() {
        assertArrayEquals(intArrayOf(), BakeHitTestLogic.reversePaintOrderIndices(floatArrayOf()))
        assertArrayEquals(intArrayOf(0), BakeHitTestLogic.reversePaintOrderIndices(floatArrayOf(0f)))
        assertArrayEquals(intArrayOf(2, 1, 0), BakeHitTestLogic.reversePaintOrderIndices(floatArrayOf(0f, 0f, 0f)))
        // Paint order back-to-front: idx 1 (z=0), idx 3 (z=5), idx 0 (z=10), idx 2 (z=10)
        // Reverse paint order front-to-back: 2, 0, 3, 1
        assertArrayEquals(
            intArrayOf(2, 0, 3, 1),
            BakeHitTestLogic.reversePaintOrderIndices(floatArrayOf(10f, 0f, 10f, 5f)),
        )
        assertArrayEquals(
            intArrayOf(1, 0, 2),
            BakeHitTestLogic.reversePaintOrderIndices(floatArrayOf(0f, 2f, -1f)),
        )
    }

    @Test
    fun hasNonUniformZDetectsDifferingLevels() {
        assertFalse(BakeHitTestLogic.hasNonUniformZ(floatArrayOf()))
        assertFalse(BakeHitTestLogic.hasNonUniformZ(floatArrayOf(0f)))
        assertFalse(BakeHitTestLogic.hasNonUniformZ(floatArrayOf(2f, 2f, 2f)))
        assertTrue(BakeHitTestLogic.hasNonUniformZ(floatArrayOf(0f, 1f)))
        assertTrue(BakeHitTestLogic.hasNonUniformZ(floatArrayOf(0f, 0f, -1f)))
    }

    @Test
    fun clippingAndPointerPassThroughRulesMatchCssSemantics() {
        assertFalse(BakeHitTestLogic.shouldClipHitTest(overflowClip = false, isScrollContainer = false))
        assertTrue(BakeHitTestLogic.shouldClipHitTest(overflowClip = true, isScrollContainer = false))
        assertTrue(BakeHitTestLogic.shouldClipHitTest(overflowClip = false, isScrollContainer = true))

        assertTrue(BakeHitTestLogic.canSelfConsumeHit(inBounds = true, passesPointerThrough = false))
        assertFalse(BakeHitTestLogic.canSelfConsumeHit(inBounds = false, passesPointerThrough = false))
        assertFalse(BakeHitTestLogic.canSelfConsumeHit(inBounds = true, passesPointerThrough = true))
    }

    @Test
    fun shouldDispatchToChildAllowsOverflowingUnclippedContainersAndBlocksClippedOrInvisible() {
        // Hidden view never receives dispatch
        assertFalse(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = false,
                inChildBounds = true,
                childIsBakeContainer = true,
                childClipsHitTest = false,
                childPassesPointerThrough = false,
            ),
        )
        // Unclipped BakeView container is descended into even outside bounds and even with pointer-events: none
        assertTrue(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = false,
                childIsBakeContainer = true,
                childClipsHitTest = false,
                childPassesPointerThrough = false,
            ),
        )
        assertTrue(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = false,
                childIsBakeContainer = true,
                childClipsHitTest = false,
                childPassesPointerThrough = true,
            ),
        )
        // Clipped BakeView container blocks out-of-bounds dispatch
        assertFalse(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = false,
                childIsBakeContainer = true,
                childClipsHitTest = true,
                childPassesPointerThrough = false,
            ),
        )
        // Non-BakeView leaf requires both in-bounds and !passesPointerThrough
        assertTrue(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = true,
                childIsBakeContainer = false,
                childClipsHitTest = true,
                childPassesPointerThrough = false,
            ),
        )
        assertFalse(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = false,
                childIsBakeContainer = false,
                childClipsHitTest = true,
                childPassesPointerThrough = false,
            ),
        )
        assertFalse(
            BakeHitTestLogic.shouldDispatchToChild(
                visible = true,
                inChildBounds = true,
                childIsBakeContainer = false,
                childClipsHitTest = true,
                childPassesPointerThrough = true,
            ),
        )
    }

    @Test
    fun shouldBlockBehindSiblingsBlocksOnlyWhenChildHasOpaqueHit() {
        assertTrue(BakeHitTestLogic.shouldBlockBehindSiblings(childHasOpaqueHitAtPoint = true))
        assertFalse(BakeHitTestLogic.shouldBlockBehindSiblings(childHasOpaqueHitAtPoint = false))
    }
}
