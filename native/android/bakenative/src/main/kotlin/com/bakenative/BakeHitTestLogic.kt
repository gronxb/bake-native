package com.bakenative

/**
 * Pure hit-testing decisions shared by Android view dispatch, scroll touch-action probing,
 * and hover/wheel routing. Kept free of Android framework types for fast JVM unit testing.
 */
internal object BakeHitTestLogic {
    fun isPointInBox(x: Float, y: Float, width: Int, height: Int): Boolean =
        width > 0 && height > 0 && x >= 0f && y >= 0f && x < width.toFloat() && y < height.toFloat()

    /**
     * Whether `(x, y)` lies inside a border of the given widths. `overflow` clips there (CSS
     * Overflow 3), so on the border a clipping box is hit itself, not its children.
     */
    fun isInsideBorder(
        x: Float, y: Float, width: Int, height: Int,
        left: Float, top: Float, right: Float, bottom: Float,
    ): Boolean = x >= left && y >= top && x < width - right && y < height - bottom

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
