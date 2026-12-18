package com.bakenative

/**
 * Pure hit-testing decisions shared by Android view dispatch, scroll touch-action probing,
 * and hover/wheel routing. Kept free of Android framework types for fast JVM unit testing.
 */
internal object BakeHitTestLogic {
    fun isPointInBox(x: Float, y: Float, width: Int, height: Int): Boolean =
        width > 0 && height > 0 && x >= 0f && y >= 0f && x < width.toFloat() && y < height.toFloat()

    /**
     * Returns true when sibling z-levels differ and cannot be visited in plain reverse child order.
     */
    fun hasNonUniformZ(zValues: FloatArray): Boolean {
        if (zValues.size <= 1) return false
        val first = zValues[0]
        for (i in 1 until zValues.size) {
            if (zValues[i] != first) return true
        }
        return false
    }

    /**
     * Returns child indices ordered front-to-back: descending by [zValues], breaking ties by
     * descending child index (matching CSS paint order and Android's Z-sorted touch dispatch).
     */
    fun reversePaintOrderIndices(zValues: FloatArray): IntArray {
        val n = zValues.size
        val indices = IntArray(n) { n - 1 - it }
        if (n <= 1) return indices
        for (i in 1 until n) {
            val idx = indices[i]
            val z = zValues[idx]
            var j = i - 1
            while (j >= 0 && zValues[indices[j]] < z) {
                indices[j + 1] = indices[j]
                j--
            }
            indices[j + 1] = idx
        }
        return indices
    }

    /**
     * Containers clip hit-testing when CSS `overflow` clips (`hidden | clip | scroll | auto`)
     * or when the view is a scroll viewport (`BakeScroll`).
     */
    fun shouldClipHitTest(overflowClip: Boolean, isScrollContainer: Boolean): Boolean =
        overflowClip || isScrollContainer

    /**
     * A view can only consume a touch on its own box when the point lies inside its bounds and
     * CSS `pointer-events` is neither `none` nor `box-none`.
     */
    fun canSelfConsumeHit(inBounds: Boolean, passesPointerThrough: Boolean): Boolean =
        inBounds && !passesPointerThrough

    /**
     * Whether hit-testing / touch dispatch should descend into a child view.
     *
     * Unclipped `BakeView` containers (`overflow: visible`) are always entered even when the point
     * is outside their own frame (so overflowing children are hit before earlier siblings behind)
     * and even when the container itself has `pointer-events: none` (so `pointer-events: auto`
     * descendants remain interactive).
     */
    fun shouldDispatchToChild(
        visible: Boolean,
        inChildBounds: Boolean,
        childIsBakeContainer: Boolean,
        childClipsHitTest: Boolean,
        childPassesPointerThrough: Boolean,
    ): Boolean {
        if (!visible) return false
        if (childIsBakeContainer) {
            return !childClipsHitTest || inChildBounds
        }
        return inChildBounds && !childPassesPointerThrough
    }

    /**
     * Whether a front sibling that occupies the hit point with a non-pass-through box (or an
     * unclipped non-pass-through descendant) must stop touch dispatch from falling through to
     * lower-painted siblings behind it (such as a `z-index: -1` range slider or a covered button),
     * even when the front sibling itself has no click/touch listener.
     *
     * Ancestor bubbling (to a clickable parent or enclosing scroll container) still proceeds
     * normally after stopping the sibling loop.
     */
    fun shouldBlockBehindSiblings(childHasOpaqueHitAtPoint: Boolean): Boolean =
        childHasOpaqueHitAtPoint
}
