package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.view.Choreographer
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.OverScroller
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/** How far the core lets the view of [node] scroll, dp. An interface, as a function type makes objects of its numbers. */
internal fun interface BakeScrollLimit {
    fun dp(node: Long, horizontal: Boolean): Float
}

/**
 * Native vertical + horizontal scroll container with OverScroller, StickyConstraint tracking,
 * core scroll offset syncing, and Choreographer-throttled scroll event dispatch.
 */
class BakeScroll(context: Context) : BakeView(context) {
    internal var boxPassesTouches = false
    /** A `KeyboardAwareScrollView` brings its field into view by itself, with an offset of the app. */
    internal var scrollsForKeyboard = false
    internal var scrollLimit: BakeScrollLimit? = null
    internal var scrollLimitNode = 0L
    internal var boundHandlerMask = 0
    /** The height of the page as the core counts it. Only in the scroll view of the root; `NaN` before its first layout. */
    internal var pageHeightDp = Float.NaN
    /** False while Rust holds the document: a scroll reports its offset to it. */
    internal var canReport: (() -> Boolean)? = null
    private val scroller = OverScroller(context)
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val minFlingVelocity = ViewConfiguration.get(context).scaledMinimumFlingVelocity
    private val maxFlingVelocity = ViewConfiguration.get(context).scaledMaximumFlingVelocity
    private val density = context.resources.displayMetrics.density

    private var velocityTracker: VelocityTracker? = null
    private var isDragging = false
    /** The content goes on after a drag, unlike in an animated scrollTo. */
    private var flinging = false
        set(value) {
            if (field == value) return
            field = value
            if (value) BakeCoasting.started(coaster) else BakeCoasting.ended(coaster)
        }
    /** This touch stopped the fling, so it belongs to this view from its first event. */
    private var takesTouch = false
    private var dragHorizontal = false
    private var downX = 0f
    private var downY = 0f
    private var lastX = 0f
    private var lastY = 0f

    private var scrollListener: ((Double) -> Unit)? = null
    private var scrollDetailListener: ((xDp: Float, yDp: Float, heightDp: Float) -> Unit)? = null
    private var intervalDp = 0f
    private var pagingEnabled = false
    private var reportsDrag = false

    internal fun setScrollOptions(interval: Float, paging: Boolean, events: Boolean) {
        intervalDp = interval
        pagingEnabled = paging
        reportsDrag = events
    }

    internal var onScrollPhase: ((String, Float, Float) -> Unit)? = null
    private var frameCallbackPosted = false
    private var lastDispatchedScrollX = Int.MIN_VALUE
    private var lastDispatchedScrollY = Int.MIN_VALUE

    internal var scrollLocked: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            if (value) {
                stopScroll()
                isDragging = false
                velocityTracker?.recycle()
                velocityTracker = null
            }
        }

    private var snapStep = 0f
    private var emitsDrag = false
    private var waitingForRest = false
    private var heldMotion = false

    private fun beginDrag(horizontal: Boolean) {
        isDragging = true
        dragHorizontal = horizontal
        heldMotion = false
        snapStep = when {
            intervalDp > 0 -> intervalDp * density
            pagingEnabled -> (if (horizontal) width else height).toFloat()
            else -> 0f
        }
        emitsDrag = reportsDrag
        if (emitsDrag) emitPhase("scrollbegindrag")
        dismissKeyboardForUserInteraction(this)
    }

    private fun emitPhase(name: String) {
        onScrollPhase?.invoke(name, scrollX / density, scrollY / density)
    }

    private fun stopScroll(hold: Boolean = false) {
        heldMotion = hold && (heldMotion || waitingForRest)
        waitingForRest = false
        stopFling()
    }

    private fun stopFling() {
        if (!scroller.isFinished) scroller.abortAnimation()
        flinging = false
    }

    /** Use OverScroller's projected resting place for a fling and the current position for a slow lift. */
    private fun releaseDrag(vx: Int, vy: Int) {
        val dragged = isDragging
        val settling = dragged || heldMotion
        val hasVelocity = vx != 0 || vy != 0
        heldMotion = false
        isDragging = false
        if (hasVelocity) scroller.fling(scrollX, scrollY, vx, vy, 0, maxScrollX(), 0, maxScrollY())
        if (settling && snapStep > 0f) {
            val x = if (hasVelocity) scroller.finalX else scrollX
            val y = if (hasVelocity) scroller.finalY else scrollY
            val dx = if (dragHorizontal) BakeScrollMath.snapTarget(x, maxScrollX(), snapStep) - scrollX else 0
            val dy = if (dragHorizontal) 0 else BakeScrollMath.snapTarget(y, maxScrollY(), snapStep) - scrollY
            if (hasVelocity) scroller.abortAnimation()
            if (dx != 0 || dy != 0) scroller.startScroll(scrollX, scrollY, dx, dy, 250)
        }
        waitingForRest = settling && (emitsDrag || snapStep > 0f)
        flinging = !scroller.isFinished
        if (dragged && emitsDrag) {
            dispatchScrollIfChanged()
            emitPhase("scrollenddrag")
        }
        if (flinging) scheduleFrameStep() else stepFlingAndDispatch()
    }

    internal val coaster: BakeCoaster = object : BakeCoaster {
        override val coasts: Boolean
            get() {
                // As Android's ScrollView: bring the scroller up to now, a frame may be due.
                if (!flinging || !scroller.computeScrollOffset() || scroller.isFinished) return false
                return clampScrollX(scroller.finalX) != scrollX || clampScrollY(scroller.finalY) != scrollY
            }

        override val dragsTouch: Boolean get() = isDragging

        // A coasting ancestor takes the touch. The child's pending frame still owes
        // a rest event at the stopped offset unless a new command supersedes it.
        override fun stop() = stopFling()

        override fun takeTouch() {
            takesTouch = true
        }

        override fun releaseTouch() {
            takesTouch = false
        }
    }

    private val frameCallback = Choreographer.FrameCallback {
        frameCallbackPosted = false
        stepFlingAndDispatch()
    }

    internal var alwaysClipToBounds: Boolean = false

    init {
        box.overflowClip = true
        clipChildren = false
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (alwaysClipToBounds && !box.overflowClip && width > 0 && height > 0) {
            val save = canvas.save()
            canvas.clipRect(scrollX, scrollY, scrollX + width, scrollY + height)
            super.dispatchDraw(canvas)
            canvas.restoreToCount(save)
        } else {
            super.dispatchDraw(canvas)
        }
    }

    /** The box (background, border) stays on the visible box while the content scrolls. */
    override fun onDraw(canvas: Canvas) {
        val save = canvas.save()
        canvas.translate(scrollX.toFloat(), scrollY.toFloat())
        super.onDraw(canvas)
        canvas.restoreToCount(save)
    }

    fun setScrollHandler(listener: ((Double) -> Unit)?) {
        scrollListener = listener
    }

    internal fun setScrollDetailHandler(listener: ((xDp: Float, yDp: Float, heightDp: Float) -> Unit)?) {
        scrollDetailListener = listener
    }

    fun updateStickyDescendants() {
        BakeStickyHelper.applyStickyInScroll(this, scrollX, scrollY, width, height, density)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        updateStickyDescendants()
    }

    override fun onScrollChanged(l: Int, t: Int, oldl: Int, oldt: Int) {
        super.onScrollChanged(l, t, oldl, oldt)
        updateStickyDescendants()
    }

    fun scrollToDp(xDp: Float, yDp: Float, animated: Boolean) {
        val tx = clampScrollX((xDp * density).roundToInt())
        val ty = clampScrollY((yDp * density).roundToInt())
        // The core moves the content to its end when a layout put that before the offset. What moves it at that moment goes on.
        val newEnd = !animated && (tx < scrollX || ty < scrollY) && tx == clampScrollX(scrollX) && ty == clampScrollY(scrollY)
        if (newEnd && flinging) return coastFromNewEnd(tx, ty)
        if (newEnd && animatesToAPlaceInside()) return jumpTo(tx, ty)
        waitingForRest = false
        heldMotion = false
        flinging = false
        if (animated) {
            scroller.startScroll(scrollX, scrollY, tx - scrollX, ty - scrollY, 250)
            scheduleFrameStep()
        } else {
            if (!scroller.isFinished) scroller.abortAnimation()
            jumpTo(tx, ty)
        }
    }

    private fun jumpTo(x: Int, y: Int) {
        scrollTo(x, y)
        invalidate()
        updateStickyDescendants()
        dispatchScrollIfChanged()
    }

    /** An animated scrollTo is under way, and its target still exists. */
    private fun animatesToAPlaceInside(): Boolean = !flinging && !scroller.isFinished &&
        clampScrollX(scroller.finalX) == scroller.finalX && clampScrollY(scroller.finalY) == scroller.finalY

    private fun coastFromNewEnd(x: Int, y: Int) {
        val speed = scroller.currVelocity
        val vx = if (x < scrollX) BakeScrollMath.velocityFromNewEnd(scroller.currX, scroller.finalX, speed) else 0
        val vy = if (y < scrollY) BakeScrollMath.velocityFromNewEnd(scroller.currY, scroller.finalY, speed) else 0
        scroller.abortAnimation()
        if (vx == 0 && vy == 0) {
            flinging = false
        } else {
            scroller.fling(x, y, vx, vy, 0, maxScrollX(), 0, maxScrollY())
            scheduleFrameStep()
        }
        jumpTo(x, y)
    }

    /** Scrolls [rect], in the coordinates of the content, into the box, as far as needed. */
    internal fun reveal(rect: Rect): Boolean {
        if (scrollLocked || scrollsForKeyboard || canReport?.invoke() == false) return false
        val tx = clampScrollX(scrollX + BakeScrollMath.revealDelta(rect.left, rect.right, scrollX, scrollX + width))
        val ty = clampScrollY(scrollY + BakeScrollMath.revealDelta(rect.top, rect.bottom, scrollY, scrollY + height))
        if (tx == scrollX && ty == scrollY) return false
        scrollToDp(tx / density, ty / density, animated = false)
        return true
    }

    /** A text field asks for this to show its caret. */
    override fun requestChildRectangleOnScreen(child: View, rectangle: Rect, immediate: Boolean): Boolean {
        rectangle.offset(child.left - child.scrollX, child.top - child.scrollY)
        return reveal(rectangle)
    }

    private fun maxScrollX(): Int {
        scrollLimit?.let { return (it.dp(scrollLimitNode, true) * density).roundToInt() }
        if (childCount == 0) return 0
        var maxRight = 0
        for (i in 0 until childCount) {
            val r = getChildAt(i).right
            if (r > maxRight) maxRight = r
        }
        return max(0, maxRight - width)
    }

    private fun maxScrollY(): Int {
        scrollLimit?.let { return (it.dp(scrollLimitNode, false) * density).roundToInt() }
        if (!pageHeightDp.isNaN()) return max(0, (pageHeightDp * density).roundToInt() - height)
        if (childCount == 0) return 0
        var maxBottom = 0
        for (i in 0 until childCount) {
            val b = getChildAt(i).bottom
            if (b > maxBottom) maxBottom = b
        }
        return max(0, maxBottom - height)
    }

    private fun clampScrollX(x: Int): Int = BakeScrollMath.clampScrollOffset(x, maxScrollX())

    private fun clampScrollY(y: Int): Int = BakeScrollMath.clampScrollOffset(y, maxScrollY())

    // The scroll extent Android's own views read (canScrollVertically, accessibility).
    override fun computeVerticalScrollRange(): Int = height + maxScrollY()
    override fun computeVerticalScrollOffset(): Int = scrollY
    override fun computeVerticalScrollExtent(): Int = height
    override fun computeHorizontalScrollRange(): Int = width + maxScrollX()
    override fun computeHorizontalScrollOffset(): Int = scrollX
    override fun computeHorizontalScrollExtent(): Int = width

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        if (scrollLocked) return
        val maxY = maxScrollY()
        val maxX = maxScrollX()
        info.isScrollable = maxY > 0 || maxX > 0
        val down = BakeScrollAccess.canMove(scrollY, maxY, forward = true)
        val up = BakeScrollAccess.canMove(scrollY, maxY, forward = false)
        val right = BakeScrollAccess.canMove(scrollX, maxX, forward = true)
        val left = BakeScrollAccess.canMove(scrollX, maxX, forward = false)
        if (down || right) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
        if (up || left) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
        if (down) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN)
        if (up) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP)
        if (right) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT)
        if (left) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT)
    }

    override fun performAccessibilityAction(action: Int, arguments: android.os.Bundle?): Boolean {
        if (scrollLocked) return super.performAccessibilityAction(action, arguments)
        val maxY = maxScrollY()
        val maxX = maxScrollX()
        val vertical = maxY > 0
        val (horizontal, forward) = when (action) {
            AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> !vertical to true
            AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> !vertical to false
            android.R.id.accessibilityActionScrollDown -> false to true
            android.R.id.accessibilityActionScrollUp -> false to false
            android.R.id.accessibilityActionScrollRight -> true to true
            android.R.id.accessibilityActionScrollLeft -> true to false
            else -> return super.performAccessibilityAction(action, arguments)
        }
        val tx = if (horizontal) BakeScrollAccess.pageStep(scrollX, maxX, width, forward) else scrollX
        val ty = if (horizontal) scrollY else BakeScrollAccess.pageStep(scrollY, maxY, height, forward)
        if (tx == scrollX && ty == scrollY) return false
        scrollToDp(tx / density, ty / density, animated = false)
        return true
    }

    private fun scheduleFrameStep() {
        if (!frameCallbackPosted) {
            frameCallbackPosted = true
            Choreographer.getInstance().postFrameCallback(frameCallback)
        }
    }

    private fun dispatchScrollIfChanged() {
        val curX = scrollX
        val curY = scrollY
        if (curX != lastDispatchedScrollX || curY != lastDispatchedScrollY) {
            lastDispatchedScrollX = curX
            lastDispatchedScrollY = curY
            val xDp = curX.toFloat() / density
            val yDp = curY.toFloat() / density
            val hDp = height.toFloat() / density
            scrollDetailListener?.invoke(xDp, yDp, hDp)
            scrollListener?.invoke(yDp.toDouble())
        }
    }

    private fun stepFlingAndDispatch() {
        if (scroller.computeScrollOffset()) {
            val nextX = clampScrollX(scroller.currX)
            val nextY = clampScrollY(scroller.currY)
            if (nextX != scrollX || nextY != scrollY) {
                scrollTo(nextX, nextY)
                updateStickyDescendants()
            }
            // Past a new end the content waits there until the animation comes back inside, as in Chromium.
            if (!scroller.isFinished && (nextX == scroller.currX && nextY == scroller.currY || animatesToAPlaceInside())) {
                scheduleFrameStep()
            } else if (nextX != scroller.currX || nextY != scroller.currY) {
                scroller.abortAnimation()
            }
        }
        if (scroller.isFinished) flinging = false
        dispatchScrollIfChanged()
        if (waitingForRest && scroller.isFinished) {
            waitingForRest = false
            if (emitsDrag) emitPhase("momentumscrollend")
        }
    }

    private var downAllowedAxes = 3
    private val innerDrag = BakeInnerDrag(this)
    private var viewUnderDown: View? = null

    private fun hitAllowedTouchAxes(view: View, x: Float, y: Float, inheritedAxes: Int): Int {
        if (view.visibility != VISIBLE) return -1
        val inSelf = BakeHitTestLogic.isPointInBox(x, y, view.width, view.height)
        val clips = view !is BakeView || view.clipsHitTesting()
        if (clips && !inSelf) return -1
        val mask = BakeTouchAction.get(view)
        val merged = inheritedAxes and BakeScrollMath.touchActionAllowedAxes(mask)
        if (view is ViewGroup && (view !is BakeView || view.showsChildrenAt(x, y))) {
            val local = FloatArray(2)
            var childHit = -1
            firstChildInReversePaintOrder(view) { c ->
                if (c.visibility != VISIBLE) return@firstChildInReversePaintOrder false
                if (!transformPointToChildLocal(view, c, x, y, local)) return@firstChildInReversePaintOrder false
                val childIsBake = c is BakeView
                val childClips = !childIsBake || c.clipsHitTesting()
                val inChild = BakeHitTestLogic.isPointInBox(local[0], local[1], c.width, c.height)
                if (!BakeHitTestLogic.shouldDispatchToChild(
                        visible = true,
                        inChildBounds = inChild,
                        childIsBakeContainer = childIsBake,
                        childClipsHitTest = childClips,
                        childPassesPointerThrough = BakePointerPassThrough.isPassThrough(c),
                    )
                ) {
                    return@firstChildInReversePaintOrder false
                }
                val hit = hitAllowedTouchAxes(c, local[0], local[1], merged)
                if (hit != -1) {
                    childHit = hit
                    true
                } else {
                    false
                }
            }
            if (childHit != -1) return childHit
        }
        if (!BakeHitTestLogic.canSelfConsumeHit(inSelf, BakePointerPassThrough.isPassThrough(view))) {
            return -1
        }
        viewUnderDown = view
        return merged
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
        if (scrollLocked) {
            stopScroll()
            takesTouch = false
            isDragging = false
            return false
        }
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                stopScroll(hold = true)
                if (heldMotion) takesTouch = true
                downX = ev.x; lastX = ev.x
                downY = ev.y; lastY = ev.y
                isDragging = false
                if (!heldMotion) dragHorizontal = false
                viewUnderDown = null
                val hit = hitAllowedTouchAxes(this, ev.x, ev.y, 3)
                innerDrag.down(ev.x, ev.y, viewUnderDown)
                viewUnderDown = null
                downAllowedAxes = if (hit >= 0) hit else 3
                velocityTracker?.recycle()
                velocityTracker = VelocityTracker.obtain().apply { addMovement(ev) }
                if (takesTouch) {
                    parent?.requestDisallowInterceptTouchEvent(true)
                    // onTouchEvent adds this event itself.
                    velocityTracker?.clear()
                }
                return takesTouch
            }
            MotionEvent.ACTION_MOVE -> {
                if (downAllowedAxes == 0 || innerDrag.takes(ev.x, ev.y)) return false
                velocityTracker?.addMovement(ev)
                val adx = abs(ev.x - downX)
                val ady = abs(ev.y - downY)
                val canH = (downAllowedAxes and 1) != 0 && maxScrollX() > 0
                val canV = (downAllowedAxes and 2) != 0 && maxScrollY() > 0
                when (BakeScrollMath.decideDragAxis(adx, ady, touchSlop, canH, canV)) {
                    BakeDragAxis.HORIZONTAL -> {
                        beginDrag(true)
                        lastX = ev.x
                        lastY = ev.y
                        return true
                    }
                    BakeDragAxis.VERTICAL -> {
                        beginDrag(false)
                        lastX = ev.x
                        lastY = ev.y
                        return true
                    }
                    BakeDragAxis.NONE -> Unit
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                isDragging = false
                downAllowedAxes = 3
                innerDrag.end()
                velocityTracker?.recycle()
                velocityTracker = null
            }
        }
        return false
    }

    override fun onTouchEvent(ev: MotionEvent): Boolean {
        // It only takes the touch of its own press, if it has one. The page never does.
        if (scrollLocked) return !boxPassesTouches && isClickable
        if (velocityTracker == null) velocityTracker = VelocityTracker.obtain()
        velocityTracker?.addMovement(ev)
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                stopScroll(hold = true)
                if (heldMotion) takesTouch = true
                downX = ev.x; lastX = ev.x
                downY = ev.y; lastY = ev.y
                if (takesTouch) return true
                // A fixed page stays above its siblings, and a box takes its press, even when its content fits the viewport.
                return !boxPassesTouches &&
                    (maxScrollX() > 0 || maxScrollY() > 0 || isClickable || BakeStickyHelper.isFixed(this))
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = lastX - ev.x
                val dy = lastY - ev.y
                lastX = ev.x
                lastY = ev.y
                if (!isDragging) {
                    val adx = abs(ev.x - downX)
                    val ady = abs(ev.y - downY)
                    // What was under the finger set no limit unless this view took the touch from it.
                    val axes = if (takesTouch) downAllowedAxes else 3
                    val canH = (axes and 1) != 0 && maxScrollX() > 0
                    val canV = (axes and 2) != 0 && maxScrollY() > 0
                    when (BakeScrollMath.decideDragAxis(adx, ady, touchSlop, canH, canV)) {
                        BakeDragAxis.HORIZONTAL -> {
                            beginDrag(true)
                        }
                        BakeDragAxis.VERTICAL -> {
                            beginDrag(false)
                        }
                        BakeDragAxis.NONE -> Unit
                    }
                }
                // A tap must not displace the page before the gesture crosses touch slop.
                if (!isDragging) return true
                val nextX = if (dragHorizontal || maxScrollY() == 0) clampScrollX(scrollX + dx.roundToInt()) else scrollX
                val nextY = if (!dragHorizontal || maxScrollX() == 0) clampScrollY(scrollY + dy.roundToInt()) else scrollY
                if (nextX != scrollX || nextY != scrollY) {
                    scrollTo(nextX, nextY)
                    updateStickyDescendants()
                    scheduleFrameStep()
                }
                return true
            }
            MotionEvent.ACTION_UP -> {
                velocityTracker?.computeCurrentVelocity(1000, maxFlingVelocity.toFloat())
                val vx = velocityTracker?.xVelocity ?: 0f
                val vy = velocityTracker?.yVelocity ?: 0f
                val (flingX, flingY) = BakeScrollMath.computeFlingVelocity(dragHorizontal, vx, vy, minFlingVelocity)
                takesTouch = false
                releaseDrag(if (isDragging) flingX else 0, if (isDragging) flingY else 0)
                velocityTracker?.recycle()
                velocityTracker = null
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                if (isDragging || heldMotion) releaseDrag(0, 0)
                takesTouch = false
                velocityTracker?.recycle()
                velocityTracker = null
                return true
            }
        }
        return super.onTouchEvent(ev)
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        if (frameCallbackPosted) {
            Choreographer.getInstance().removeFrameCallback(frameCallback)
            frameCallbackPosted = false
        }
        stopScroll()
        isDragging = false
        takesTouch = false
        velocityTracker?.recycle()
        velocityTracker = null
    }
}
