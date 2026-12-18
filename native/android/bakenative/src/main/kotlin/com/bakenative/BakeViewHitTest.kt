package com.bakenative

import android.graphics.Matrix
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import java.util.WeakHashMap

/**
 * Tracks CSS `pointer-events: none | box-none` pass-through state propagated via
 * `BORDER_STYLE_PASSES_POINTER_FLAG` from `bake-core`.
 */
internal object BakePointerPassThrough {
    private val nonBoxViews = WeakHashMap<View, Boolean>()

    fun set(view: View, passesThrough: Boolean) {
        if (view is BakeView) {
            view.passesPointerThrough = passesThrough
        } else if (passesThrough) {
            nonBoxViews[view] = true
        } else {
            nonBoxViews.remove(view)
        }
    }

    fun isPassThrough(view: View): Boolean =
        if (view is BakeView) view.passesPointerThrough else nonBoxViews[view] == true

    fun clear(view: View) {
        if (view is BakeView) {
            view.passesPointerThrough = false
        } else {
            nonBoxViews.remove(view)
        }
    }
}

internal fun BakeView.clipsHitTesting(): Boolean =
    BakeHitTestLogic.shouldClipHitTest(box.overflowClip, this is BakeScroll)

internal fun isChildVisibleForTouch(child: View): Boolean =
    child.visibility == View.VISIBLE || child.animation != null

/**
 * Transforms `(parentX, parentY)` in [parent]'s local space into [child]'s local space,
 * inverting [child]'s transform matrix and any active animation matrix.
 * Returns `false` if a transform matrix is singular (e.g. `scale(0)`).
 */
internal fun transformPointToChildLocal(
    parent: ViewGroup,
    child: View,
    parentX: Float,
    parentY: Float,
    outPt: FloatArray,
): Boolean {
    outPt[0] = parentX + parent.scrollX - child.left
    outPt[1] = parentY + parent.scrollY - child.top
    if (!child.matrix.isIdentity) {
        val inv = Matrix()
        if (!child.matrix.invert(inv)) return false
        inv.mapPoints(outPt)
    }
    val anim = BakeStickyHelper.activeAnimationMatrix(child) ?: child.animationMatrix
    if (anim != null && !anim.isIdentity) {
        val inv = Matrix()
        if (!anim.invert(inv)) return false
        inv.mapPoints(outPt)
    }
    return true
}

/**
 * Obtains a copy of [ev] transformed into [child]'s local coordinate space. Caller must recycle
 * the returned [MotionEvent]. Returns `null` if [child]'s transform matrix is singular.
 */
internal fun obtainChildMotionEvent(
    parent: ViewGroup,
    child: View,
    ev: MotionEvent,
    overrideAction: Int? = null,
): MotionEvent? {
    val offsetX = (parent.scrollX - child.left).toFloat()
    val offsetY = (parent.scrollY - child.top).toFloat()
    val hasMatrix = !child.matrix.isIdentity
    val anim = BakeStickyHelper.activeAnimationMatrix(child) ?: child.animationMatrix
    val hasAnim = anim != null && !anim.isIdentity
    var invMatrix: Matrix? = null
    if (hasMatrix) {
        invMatrix = Matrix()
        if (!child.matrix.invert(invMatrix)) return null
    }
    var invAnim: Matrix? = null
    if (hasAnim) {
        invAnim = Matrix()
        if (!anim!!.invert(invAnim)) return null
    }
    val local = MotionEvent.obtain(ev)
    if (overrideAction != null) local.action = overrideAction
    local.offsetLocation(offsetX, offsetY)
    if (invMatrix != null) local.transform(invMatrix)
    if (invAnim != null) local.transform(invAnim)
    return local
}

/**
 * Snapshots [parent]'s children in reverse paint order (highest Z first, ties by descending index).
 * Used before dispatching `ACTION_DOWN` so DOM/view mutations inside a child's touch handler
 * cannot shift indices or cause a `NullPointerException`.
 */
internal fun snapshotChildrenInReversePaintOrder(parent: ViewGroup): List<View> {
    val count = parent.childCount
    if (count == 0) return emptyList()
    if (count == 1) return listOfNotNull(parent.getChildAt(0))
    val first = parent.getChildAt(0)
    val firstZ = first?.z ?: 0f
    var nonUniformZ = false
    for (i in 1 until count) {
        val c = parent.getChildAt(i) ?: continue
        if (c.z != firstZ) {
            nonUniformZ = true
            break
        }
    }
    val out = ArrayList<View>(count)
    if (!nonUniformZ) {
        for (i in count - 1 downTo 0) {
            parent.getChildAt(i)?.let { out.add(it) }
        }
        return out
    }
    val zValues = FloatArray(count) { parent.getChildAt(it)?.z ?: 0f }
    val order = BakeHitTestLogic.reversePaintOrderIndices(zValues)
    for (idx in order) {
        parent.getChildAt(idx)?.let { out.add(it) }
    }
    return out
}

/**
 * Visits [parent]'s children in reverse paint order (highest Z first, ties by descending index).
 * Stops early when [visit] returns `true`.
 */
internal inline fun firstChildInReversePaintOrder(
    parent: ViewGroup,
    visit: (View) -> Boolean,
): Boolean {
    val count = parent.childCount
    if (count == 0) return false
    if (count == 1) {
        val only = parent.getChildAt(0) ?: return false
        return visit(only)
    }
    var nonUniformZ = false
    val firstZ = parent.getChildAt(0)?.z ?: 0f
    for (i in 1 until count) {
        val child = parent.getChildAt(i) ?: continue
        if (child.z != firstZ) {
            nonUniformZ = true
            break
        }
    }
    if (!nonUniformZ) {
        for (i in count - 1 downTo 0) {
            val child = parent.getChildAt(i) ?: continue
            if (visit(child)) return true
        }
        return false
    }
    val zValues = FloatArray(count) { parent.getChildAt(it)?.z ?: 0f }
    val order = BakeHitTestLogic.reversePaintOrderIndices(zValues)
    for (idx in order) {
        val child = parent.getChildAt(idx) ?: continue
        if (visit(child)) return true
    }
    return false
}

/**
 * Overflow-aware, Z-ordered, transform-aware hit-test returning the topmost descendant (or [view]
 * itself) hit at `(x, y)` in [view]'s local coordinates, respecting `overflow: visible` vs clip
 * and `pointer-events: none | box-none`.
 */
internal fun hitTestDeepestView(view: View, x: Float, y: Float, excludeSelf: Boolean = false): View? {
    if (view.visibility != View.VISIBLE) return null
    val inSelf = BakeHitTestLogic.isPointInBox(x, y, view.width, view.height)
    val clips = view !is BakeView || view.clipsHitTesting()
    if (clips && !inSelf) return null
    if (view is ViewGroup) {
        val local = FloatArray(2)
        var hit: View? = null
        firstChildInReversePaintOrder(view) { child ->
            if (child.visibility != View.VISIBLE) return@firstChildInReversePaintOrder false
            if (!transformPointToChildLocal(view, child, x, y, local)) {
                return@firstChildInReversePaintOrder false
            }
            val childIsBake = child is BakeView
            val childClips = !childIsBake || child.clipsHitTesting()
            val childInBounds = BakeHitTestLogic.isPointInBox(local[0], local[1], child.width, child.height)
            if (!BakeHitTestLogic.shouldDispatchToChild(
                    visible = true,
                    inChildBounds = childInBounds,
                    childIsBakeContainer = childIsBake,
                    childClipsHitTest = childClips,
                    childPassesPointerThrough = BakePointerPassThrough.isPassThrough(child),
                )
            ) {
                return@firstChildInReversePaintOrder false
            }
            val found = hitTestDeepestView(child, local[0], local[1])
            if (found != null) {
                hit = found
                true
            } else {
                false
            }
        }
        if (hit != null) return hit
    }
    if (excludeSelf) return null
    return if (BakeHitTestLogic.canSelfConsumeHit(inSelf, BakePointerPassThrough.isPassThrough(view))) {
        view
    } else {
        null
    }
}

/**
 * Finds the nearest ancestor (starting from the deepest view hit at `(x, y)` in [root]'s local
 * coordinates, up to but excluding [root]) matching [predicate].
 */
internal fun hitTestMatchingView(
    root: ViewGroup,
    x: Float,
    y: Float,
    predicate: (View) -> Boolean,
): View? {
    var cur: View? = hitTestDeepestView(root, x, y, excludeSelf = true)
    while (cur != null && cur !== root) {
        if (predicate(cur)) return cur
        cur = cur.parent as? View
    }
    return null
}
