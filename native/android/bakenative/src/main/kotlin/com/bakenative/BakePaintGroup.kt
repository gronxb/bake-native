package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.view.View

/** The plain box of the page. A flat one ([BakeView.flatPaint]) has no recording and draws into its parent's. */
internal class BakePaintGroup(context: Context) : BakeView(context) {
    /**
     * Every change of a child comes through here, also Android's own from `addView`, `removeView`, `layout` and
     * `setVisibility`, which never call [invalidate]. A flat child is drawn into this view, so this view changes with
     * it, and a flat parent of this one in turn. That ends at the group with the recording. Android passes a second
     * change of a view on only after it was drawn again, so a frame costs each group one step, whatever the number of
     * children. A child with its own recording ([target] below it, or not flat) needs nothing from this one.
     */
    override fun onDescendantInvalidated(child: View, target: View) {
        super.onDescendantInvalidated(child, target)
        if (child === target && child is BakeView && child.flatPaint) invalidate()
    }

    /** Android passes nothing on from a view without a size, but its children can still be seen. */
    private val isEmpty: Boolean get() = width <= 0 || height <= 0

    override fun invalidate() {
        super.invalidate()
        if (isEmpty) (parent as? View)?.invalidate()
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
        if (child !is BakeView || !child.flatPaint || !child.matrix.isIdentity ||
            child.alpha != 1f || child.animation != null || child.visibility != VISIBLE
        ) return super.drawChild(canvas, child, drawingTime)
        val save = canvas.save()
        canvas.translate((child.left - child.scrollX).toFloat(), (child.top - child.scrollY).toFloat())
        child.draw(canvas)
        canvas.restoreToCount(save)
        return false
    }
}
