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

    fun isPassThrough(view: View): Boolean = when (view) {
        is BakeScroll -> view.passesPointerThrough || view.boxPassesTouches
        is BakeView -> view.passesPointerThrough
        else -> nonBoxViews[view] == true
    }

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

/** Whether a touch at `(x, y)` in this view can reach its children: a clipping box keeps its border. */
internal fun BakeView.showsChildrenAt(x: Float, y: Float): Boolean =
    !clipsHitTesting() || box.showsChildrenAt(x, y, width, height)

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
    val anim = BakeStickyHelper.animationMatrix(child)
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
    val anim = BakeStickyHelper.animationMatrix(child)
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

/** Takes [ev] from [child]'s local coordinates to those of [parent]: the reverse of [obtainChildMotionEvent]. */
private fun toParentCoordinates(parent: ViewGroup, child: View, ev: MotionEvent) {
    BakeStickyHelper.animationMatrix(child)?.let { if (!it.isIdentity) ev.transform(it) }
    if (!child.matrix.isIdentity) ev.transform(child.matrix)
    ev.offsetLocation((child.left - parent.scrollX).toFloat(), (child.top - parent.scrollY).toFloat())
}

/**
 * [ev] of [from] in the coordinates of [target], which was a child of [from] when the touch began and has
 * another parent in the same root now: a box that changes its place in the paint order moves like that.
 * `null` when the touch ends for [target]: it left the root, is not shown, or a list can have given its row
 * to other content. Caller must recycle the returned [MotionEvent].
 */
private fun obtainMovedMotionEvent(from: View, target: View, ev: MotionEvent, overrideAction: Int? = null): MotionEvent? {
    if (!target.isAttachedToWindow) return null
    val above = ArrayList<View>()
    var at: View? = from
    while (at != null) {
        above.add(at)
        if (at is BakeNativeRootView) break
        at = at.parent as? View
    }
    val down = ArrayList<View>()
    at = target
    while (at != null && at !in above) {
        if (at.visibility != View.VISIBLE || at is BakeRecyclerList || at is BakeNativeRootView) return null
        down.add(at)
        at = at.parent as? View
    }
    val common = at ?: return null
    val up = above.subList(0, above.indexOf(common) + 1)
    if (up.any { it is BakeRecyclerList }) return null
    val moved = MotionEvent.obtain(ev)
    if (overrideAction != null) moved.action = overrideAction
    for (i in 1 until up.size) toParentCoordinates(up[i] as ViewGroup, up[i - 1], moved)
    var local = moved
    var parent = common as ViewGroup
    for (i in down.indices.reversed()) {
        val next = obtainChildMotionEvent(parent, down[i], local)
        local.recycle()
        local = next ?: return null
        (down[i] as? ViewGroup)?.let { parent = it }
    }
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
    if (view is ViewGroup && (view !is BakeView || view.showsChildrenAt(x, y))) {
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
 * Returns `true` when [child] (or an unclipped opaque descendant of [child]) occupies `(localX, localY)`
 * and is not pointer pass-through (`pointer-events: none | box-none`), meaning [child] blocks touches
 * from falling through to lower-painted siblings behind it.
 */
internal fun childHasOpaqueHitAt(
    child: View,
    localX: Float,
    localY: Float,
    inChildBounds: Boolean,
): Boolean {
    if (inChildBounds && !BakePointerPassThrough.isPassThrough(child)) return true
    if (child !is ViewGroup) return false
    return hitTestDeepestView(child, localX, localY, excludeSelf = true) != null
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

/**
 * Per-view touch-dispatch state machine for [BakeView], shared by all Bake container views.
 *
 * Standard [ViewGroup.dispatchTouchEvent] skips children whenever a touch lies outside their own
 * frame (breaking `overflow: visible` descendants) and falls through from a non-interactive front
 * sibling to siblings painted behind it (such as a `z-index: -1` slider or a covered button).
 * This dispatcher walks children in reverse paint/Z order, descends into unclipped containers,
 * stops behind-sibling fall-through once an opaque sibling covers the hit point, and still honors
 * `pointer-events: none | box-none`, clickable ancestor bubbling, and scroll interception.
 */
internal class BakeViewTouchDispatcher {
    var touchListener: View.OnTouchListener? = null
    var disallowIntercept: Boolean = false
    private var activeTouchTarget: View? = null
    private var selfHandlingTouch: Boolean = false

    fun dispatch(
        view: BakeView,
        ev: MotionEvent,
        filterForSecurity: (MotionEvent) -> Boolean,
        intercept: (MotionEvent) -> Boolean,
        handleOnTouchEvent: (MotionEvent) -> Boolean,
    ): Boolean {
        if (!filterForSecurity(ev)) return false
        val action = ev.actionMasked
        if (action == MotionEvent.ACTION_DOWN) {
            cancelActiveTouchTarget(view, ev)
            selfHandlingTouch = false
            disallowIntercept = false

            val inSelf = BakeHitTestLogic.isPointInBox(ev.x, ev.y, view.width, view.height)
            if (view.clipsHitTesting() && !inSelf) return false

            val intercepted = inSelf && !disallowIntercept && intercept(ev)
            if (!intercepted && view.showsChildrenAt(ev.x, ev.y)) {
                val localPt = FloatArray(2)
                for (child in snapshotChildrenInReversePaintOrder(view)) {
                    if (child.parent !== view || !isChildVisibleForTouch(child)) continue
                    if (!transformPointToChildLocal(view, child, ev.x, ev.y, localPt)) continue
                    val childIsBake = child is BakeView
                    val childClips = !childIsBake || child.clipsHitTesting()
                    val inChild = BakeHitTestLogic.isPointInBox(localPt[0], localPt[1], child.width, child.height)
                    if (!BakeHitTestLogic.shouldDispatchToChild(
                            visible = true,
                            inChildBounds = inChild,
                            childIsBakeContainer = childIsBake,
                            childClipsHitTest = childClips,
                            childPassesPointerThrough = BakePointerPassThrough.isPassThrough(child),
                        )
                    ) {
                        continue
                    }
                    val blocksBehind = BakeHitTestLogic.shouldBlockBehindSiblings(
                        childHasOpaqueHitAt(child, localPt[0], localPt[1], inChild),
                    )
                    val childEv = obtainChildMotionEvent(view, child, ev) ?: continue
                    val handled = try {
                        child.dispatchTouchEvent(childEv)
                    } finally {
                        childEv.recycle()
                    }
                    if (handled) {
                        activeTouchTarget = child
                        return true
                    }
                    if (blocksBehind) {
                        // Topmost opaque sibling covers the hit point: stop checking siblings
                        // painted behind it (e.g. a z-index: -1 slider or covered button) while
                        // still allowing the touch to bubble to this parent or scroll container.
                        break
                    }
                }
            }
            val hitOverflowDescendant = !inSelf && !view.clipsHitTesting() &&
                hitTestDeepestView(view, ev.x, ev.y, excludeSelf = true) != null
            if (BakeHitTestLogic.canSelfConsumeHit(
                    inSelf || hitOverflowDescendant,
                    BakePointerPassThrough.isPassThrough(view),
                ) &&
                dispatchToSelf(view, ev, hitOnOverflowDescendant = hitOverflowDescendant, handleOnTouchEvent)
            ) {
                selfHandlingTouch = true
                return true
            }
            return false
        }

        val isEnd = action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL
        val target = activeTouchTarget
        if (target != null) {
            val moved = target.parent !== view
            val movedEv = if (moved) obtainMovedMotionEvent(view, target, ev) else null
            if (moved && movedEv == null) {
                activeTouchTarget = null
                if (isEnd) disallowIntercept = false
                return false
            }
            // A view that is no longer in this one is not its to take the touch from.
            val intercepted = !moved && action != MotionEvent.ACTION_CANCEL && !disallowIntercept && intercept(ev)
            if (intercepted) {
                cancelActiveTouchTarget(view, ev)
                selfHandlingTouch = !isEnd
                if (isEnd) disallowIntercept = false
                return true
            }
            val childEv = movedEv ?: obtainChildMotionEvent(view, target, ev)
            val handled = if (childEv != null) {
                try {
                    target.dispatchTouchEvent(childEv)
                } finally {
                    childEv.recycle()
                }
            } else {
                false
            }
            if (isEnd) {
                activeTouchTarget = null
                disallowIntercept = false
            }
            return handled
        }

        if (selfHandlingTouch) {
            val inSelf = BakeHitTestLogic.isPointInBox(ev.x, ev.y, view.width, view.height)
            val hitOverflowDescendant = !inSelf && !view.clipsHitTesting() &&
                hitTestDeepestView(view, ev.x, ev.y, excludeSelf = true) != null
            val handled = dispatchToSelf(view, ev, hitOnOverflowDescendant = hitOverflowDescendant, handleOnTouchEvent)
            if (isEnd) {
                selfHandlingTouch = false
                disallowIntercept = false
            }
            return handled
        }

        if (isEnd) {
            disallowIntercept = false
        }
        return false
    }

    private fun cancelActiveTouchTarget(view: BakeView, ev: MotionEvent) {
        val target = activeTouchTarget ?: return
        activeTouchTarget = null
        val cancelEv = if (target.parent === view) {
            obtainChildMotionEvent(view, target, ev, overrideAction = MotionEvent.ACTION_CANCEL)
        } else {
            obtainMovedMotionEvent(view, target, ev, overrideAction = MotionEvent.ACTION_CANCEL)
        } ?: return
        try {
            target.dispatchTouchEvent(cancelEv)
        } finally {
            cancelEv.recycle()
        }
    }

    private fun dispatchToSelf(
        view: BakeView,
        ev: MotionEvent,
        hitOnOverflowDescendant: Boolean,
        handleOnTouchEvent: (MotionEvent) -> Boolean,
    ): Boolean {
        val listener = touchListener
        if (listener != null && view.isEnabled && listener.onTouch(view, ev)) {
            return true
        }
        if (hitOnOverflowDescendant && view !is BakeScroll && view !is BakeModalView) {
            // View.onTouchEvent clears PRESSED on ACTION_MOVE/UP when coordinates fall outside
            // [0, width) x [0, height). While the touch remains over an unclipped descendant
            // (e.g. an overflowing label/badge inside a clickable button), clamp the copy passed
            // to onTouchEvent so press/click completes cleanly, while dragging off still cancels.
            val clamped = MotionEvent.obtain(ev)
            val cx = if (view.width > 0) ev.x.coerceIn(0f, (view.width - 1).toFloat()) else 0f
            val cy = if (view.height > 0) ev.y.coerceIn(0f, (view.height - 1).toFloat()) else 0f
            clamped.setLocation(cx, cy)
            return try {
                handleOnTouchEvent(clamped)
            } finally {
                clamped.recycle()
            }
        }
        return handleOnTouchEvent(ev)
    }
}
