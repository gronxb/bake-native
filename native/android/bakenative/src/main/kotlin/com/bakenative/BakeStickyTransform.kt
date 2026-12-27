package com.bakenative

import android.graphics.Matrix
import android.os.Build
import android.view.View
import android.view.ViewGroup
import java.util.WeakHashMap

internal class BakeViewTransformState(
    var baseTxPx: Float = 0f,
    var baseTyPx: Float = 0f,
    var stickyTxPx: Float = 0f,
    var stickyTyPx: Float = 0f,
    var originXPct: Float = 50f,
    var originYPct: Float = 50f,
    var sticky: BakeStickyConstraint? = null,
    var useMatrix: Boolean = false,
    var mA: Float = 1f,
    var mB: Float = 0f,
    var mC: Float = 0f,
    var mD: Float = 1f,
    var animMatrix: Matrix? = null,
    val matrixVals: FloatArray = FloatArray(9),
)

internal object BakeStickyHelper {
    private val states = WeakHashMap<View, BakeViewTransformState>()
    private val stickyViews = WeakHashMap<View, BakeViewTransformState>()

    /** Scale x, scale y and degrees of the transform that is being applied. Views change on the main thread only. */
    private val scaleAndTurn = FloatArray(3)

    private val fixedViews = java.util.Collections.newSetFromMap(WeakHashMap<View, Boolean>())

    fun state(view: View): BakeViewTransformState =
        states.getOrPut(view) { BakeViewTransformState() }

    fun activeAnimationMatrix(view: View): Matrix? =
        if (states.isEmpty()) null else states[view]?.takeIf { it.useMatrix }?.animMatrix

    /**
     * The animation matrix [view] is drawn with: ours, or one a platform transition set. Android 9 cannot
     * read a view's matrix, so a point inside a view that is in such a transition maps without it there.
     */
    fun animationMatrix(view: View): Matrix? {
        return activeAnimationMatrix(view) ?: if (Build.VERSION.SDK_INT >= 29) view.animationMatrix else null
    }

    fun hasActiveSticky(view: View): Boolean = (states[view]?.sticky?.edgeMask ?: 0) != 0

    fun isFixed(view: View): Boolean = ((states[view]?.sticky?.edgeMask ?: 0) and 16) != 0

    fun hasAnyFixed(): Boolean = fixedViews.isNotEmpty()


    fun hasStickyInSubtree(view: View): Boolean {
        if (stickyViews.isEmpty()) return false
        if (hasActiveSticky(view)) return true
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                if (hasStickyInSubtree(view.getChildAt(i))) return true
            }
        }
        return false
    }

    fun hasFixedInSubtree(view: View): Boolean {
        if (fixedViews.isEmpty()) return false
        if (isFixed(view)) return true
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) {
                if (hasFixedInSubtree(view.getChildAt(i))) return true
            }
        }
        return false
    }

    fun refreshEnclosingScrolls(view: View) {
        if (!hasStickyInSubtree(view)) return
        var nearest: BakeScroll? = null
        var outermost: BakeScroll? = null
        var p = view.parent
        while (p is View) {
            if (p is BakeScroll) {
                if (nearest == null) nearest = p
                outermost = p
            }
            p = p.parent
        }
        nearest?.updateStickyDescendants()
        if (outermost != null && outermost !== nearest && hasFixedInSubtree(view)) {
            outermost.updateStickyDescendants()
        }
    }

    private fun applyAnimationMatrix(view: View, st: BakeViewTransformState) {
        val m = st.animMatrix ?: Matrix().also { st.animMatrix = it }
        BakeTransformMath.fillPivotMatrixValues(
            out = st.matrixVals,
            a = st.mA,
            b = st.mB,
            c = st.mC,
            d = st.mD,
            finalTx = st.baseTxPx + st.stickyTxPx,
            finalTy = st.baseTyPx + st.stickyTyPx,
            width = view.width.toFloat(),
            height = view.height.toFloat(),
            originXPct = st.originXPct,
            originYPct = st.originYPct,
        )
        m.setValues(st.matrixVals)
        BakeBenchCounts.matrix++
        if (BakeAndroid9Calls.setAnimationMatrix(view, m)) return
        // The device cannot draw the matrix. Everything but the skew goes into the view's own properties,
        // which touch reads too, so both use the same transform.
        st.useMatrix = false
        val (sx, sy, degrees) = BakeTransformMath.decomposeWithoutSkew(st.mA, st.mB, st.mC, st.mD)
        applyBaseTransform(view, st.baseTxPx, st.baseTyPx, sx, sy, degrees, st.originXPct, st.originYPct)
    }

    fun applyBaseTransformMatrix(
        view: View,
        a: Float,
        b: Float,
        c: Float,
        d: Float,
        txPx: Float,
        tyPx: Float,
        originXPct: Float,
        originYPct: Float,
    ) {
        if (BakeTransformMath.decomposeOrthogonal2d(scaleAndTurn, a, b, c, d)) {
            applyBaseTransform(
                view,
                txPx,
                tyPx,
                scaleAndTurn[0],
                scaleAndTurn[1],
                scaleAndTurn[2],
                originXPct,
                originYPct,
            )
            return
        }
        val st = state(view)
        st.baseTxPx = txPx
        st.baseTyPx = tyPx
        st.originXPct = originXPct
        st.originYPct = originYPct
        st.mA = a
        st.mB = b
        st.mC = c
        st.mD = d
        st.useMatrix = true
        if (view.translationX != 0f) view.translationX = 0f
        if (view.translationY != 0f) view.translationY = 0f
        if (view.scaleX != 1f) view.scaleX = 1f
        if (view.scaleY != 1f) view.scaleY = 1f
        if (view.rotation != 0f) view.rotation = 0f
        applyAnimationMatrix(view, st)
    }

    fun applyBaseTransform(
        view: View,
        txPx: Float,
        tyPx: Float,
        sx: Float,
        sy: Float,
        rotateDeg: Float,
        originXPct: Float,
        originYPct: Float,
    ) {
        val existing = if (states.isEmpty()) null else states[view]
        if (existing == null && txPx == 0f && tyPx == 0f && sx == 1f && sy == 1f && rotateDeg == 0f && originXPct == 50f && originYPct == 50f) {
            if (view.translationX != 0f) view.translationX = 0f
            if (view.translationY != 0f) view.translationY = 0f
            if (view.scaleX != 1f) view.scaleX = 1f
            if (view.scaleY != 1f) view.scaleY = 1f
            if (view.rotation != 0f) view.rotation = 0f
            return
        }
        val st = existing ?: state(view)
        if (st.useMatrix) {
            st.useMatrix = false
            BakeBenchCounts.matrix++
            BakeAndroid9Calls.setAnimationMatrix(view, null)
        }
        st.baseTxPx = txPx
        st.baseTyPx = tyPx
        st.originXPct = originXPct
        st.originYPct = originYPct
        val finalTx = st.baseTxPx + st.stickyTxPx
        val finalTy = st.baseTyPx + st.stickyTyPx
        if (view.translationX != finalTx) view.translationX = finalTx
        if (view.translationY != finalTy) view.translationY = finalTy
        if (view.scaleX != sx) view.scaleX = sx
        if (view.scaleY != sy) view.scaleY = sy
        if (view.rotation != rotateDeg) view.rotation = rotateDeg
        if (view.width > 0 && view.height > 0 && (originXPct != 50f || originYPct != 50f || sx != 1f || sy != 1f || rotateDeg != 0f)) {
            val px = view.width * (originXPct / 100f)
            val py = view.height * (originYPct / 100f)
            if (view.pivotX != px) view.pivotX = px
            if (view.pivotY != py) view.pivotY = py
        }
    }

    fun reapplyPivot(view: View) {
        val st = states[view] ?: return
        if (view.width > 0 && view.height > 0) {
            if (st.useMatrix) {
                applyAnimationMatrix(view, st)
            } else {
                view.pivotX = view.width * (st.originXPct / 100f)
                view.pivotY = view.height * (st.originYPct / 100f)
            }
        }
    }

    fun clearStickyOffset(view: View) {
        if (states.isEmpty()) return
        val st = states[view] ?: return
        if (st.stickyTxPx == 0f && st.stickyTyPx == 0f) return
        st.stickyTxPx = 0f
        st.stickyTyPx = 0f
        if (st.useMatrix) {
            applyAnimationMatrix(view, st)
        } else {
            view.translationX = st.baseTxPx
            view.translationY = st.baseTyPx
        }
    }

    fun setSticky(view: View, constraint: BakeStickyConstraint?) {
        val st = state(view)
        val activeConstraint = constraint?.takeIf { it.edgeMask != 0 }
        st.sticky = activeConstraint
        if (activeConstraint == null) stickyViews.remove(view) else stickyViews[view] = st
        if (activeConstraint != null && (activeConstraint.edgeMask and 16) != 0) {
            fixedViews.add(view)
        } else {
            fixedViews.remove(view)
        }
        if (activeConstraint == null) {
            st.stickyTxPx = 0f
            st.stickyTyPx = 0f
            if (st.useMatrix) {
                applyAnimationMatrix(view, st)
            } else {
                view.translationX = st.baseTxPx
                view.translationY = st.baseTyPx
            }
            return
        }
        refreshEnclosingScrolls(view)
    }

    // Resolve the current parent chain so recycled rows and reparented subtrees
    // need no attach/detach hooks. Sticky follows the nearest scroll, fixed the outermost.
    private fun scrollOwner(view: View, fixed: Boolean): BakeScroll? {
        var owner: BakeScroll? = null
        var p = view.parent
        while (p is View) {
            if (p is BakeScroll) {
                if (!fixed) return p
                owner = p
            }
            p = p.parent
        }
        return owner
    }

    fun applyStickyInScroll(
        scroll: BakeScroll,
        scrollXPx: Int,
        scrollYPx: Int,
        vpWPx: Int,
        vpHPx: Int,
        density: Float,
    ) {
        if (stickyViews.isEmpty()) return
        val sxDp = scrollXPx.toFloat() / density
        val syDp = scrollYPx.toFloat() / density
        val vpWDp = vpWPx.toFloat() / density
        val vpHDp = vpHPx.toFloat() / density
        // A sticky parent carries its subtree. Resolve its current offset independently
        // of iteration order, stopping at the scroll container that owns this constraint.
        fun remainingScroll(view: View): Pair<Float, Float> {
            var parent = view.parent
            while (parent is View && parent !== scroll) {
                val ancestor = stickyViews[parent]?.sticky
                if (ancestor != null) {
                    val (x, y) = remainingScroll(parent)
                    val (dx, dy) = ancestor.offsetForScroll(x, y, vpWDp, vpHDp)
                    return x - dx to y - dy
                }
                parent = parent.parent
            }
            return sxDp to syDp
        }
        for ((child, st) in stickyViews) {
            val sc = st.sticky ?: continue
            if (scrollOwner(child, (sc.edgeMask and 16) != 0) !== scroll) continue
            val (sx, sy) = remainingScroll(child)
            val (dxDp, dyDp) = sc.offsetForScroll(sx, sy, vpWDp, vpHDp)
            st.stickyTxPx = dxDp * density
            st.stickyTyPx = dyDp * density
            if (st.useMatrix) {
                applyAnimationMatrix(child, st)
            } else {
                child.translationX = st.baseTxPx + st.stickyTxPx
                child.translationY = st.baseTyPx + st.stickyTyPx
            }
        }
    }
}
