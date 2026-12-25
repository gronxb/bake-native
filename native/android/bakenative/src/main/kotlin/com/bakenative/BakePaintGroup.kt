package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.view.View

/** The plain box of the page. A flat one ([BakeView.flatPaint]) has no recording and draws into its parent's. */
internal class BakePaintGroup(context: Context) : BakeView(context) {
    /** Whether [child] is drawn into the recording of this view. With an effect of its own it has its own recording. */
    private fun drawsHere(child: View): Boolean = child is BakeView && child.flatPaint && child.matrix.isIdentity &&
        child.alpha == 1f && child.animation == null && child.visibility == VISIBLE

    /**
     * Every change of a child comes through here, also Android's own from `addView`, `removeView`, `layout` and
     * `setVisibility`, which never call [invalidate]. This view changes with a child that is in its recording, or that
     * belongs there from now on: one that was just hidden or moved still has to go. The step repeats in each parent and
     * ends at the group with the recording. Android passes a second change of a view on only after it was drawn again,
     * so a frame costs each group one step, whatever the number of children.
     */
    override fun onDescendantInvalidated(child: View, target: View) {
        super.onDescendantInvalidated(child, target)
        if (child === target && child is BakeView && (child.drawnIntoParent || drawsHere(child))) invalidate()
    }

    /** Android passes nothing on from a view without a size, but its children can still be seen. */
    private val isEmpty: Boolean get() = width <= 0 || height <= 0

    override fun invalidate() {
        super.invalidate()
        if (isEmpty) (parent as? View)?.invalidate()
    }

    /** A child was shown or hidden. Android tells this view so with a call of its own that ends at an empty one. */
    fun childShownOrHidden() {
        if (isEmpty) invalidate()
    }

    override fun onViewAdded(child: View) {
        super.onViewAdded(child)
        if (isEmpty) invalidate()
    }

    override fun onViewRemoved(child: View) {
        super.onViewRemoved(child)
        if (isEmpty) invalidate()
    }

    override fun drawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean {
        val here = drawsHere(child)
        if (child is BakeView) child.drawnIntoParent = here
        if (!here) return super.drawChild(canvas, child, drawingTime)
        val save = canvas.save()
        canvas.translate((child.left - child.scrollX).toFloat(), (child.top - child.scrollY).toFloat())
        child.draw(canvas)
        canvas.restoreToCount(save)
        return false
    }
}
