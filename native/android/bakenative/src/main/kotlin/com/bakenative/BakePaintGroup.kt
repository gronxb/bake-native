package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.view.View

/** The plain box of the page. A flat one ([BakeView.flatPaint]) has no recording and draws into its parent's. */
internal class BakePaintGroup(context: Context) : BakeView(context) {
    /**
     * Every invalidation of a descendant comes through here, also Android's own from `addView`, `removeView`, `layout`
     * and `setVisibility`, which never call [invalidate]. The nearest ancestor that is not flat owns the recording
     * that a flat [child] is drawn into, and has to record again. A second call before that costs it one flag test.
     */
    override fun onDescendantInvalidated(child: View, target: View) {
        // A child with its own recording records again itself, whatever changed below it.
        val source = if (child is BakeView && child.flatPaint) target else child
        super.onDescendantInvalidated(child, source)
        if (!flatPaint && source is BakeView && source.flatPaint) invalidate()
    }

    /** Android passes nothing on from a view without a size, but its children can still be seen. */
    private val isEmpty: Boolean get() = width <= 0 || height <= 0

    override fun invalidate() {
        super.invalidate()
        if (flatPaint || isEmpty) (parent as? View)?.invalidate()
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
