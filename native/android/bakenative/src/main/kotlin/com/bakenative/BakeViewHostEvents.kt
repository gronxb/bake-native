package com.bakenative

import android.os.Build
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import java.lang.ref.WeakReference

/**
 * Maps a touch point `(localX, localY)` in [v]'s local coordinate space into [rootView]'s
 * unrotated coordinate space (in pixels) by walking ancestor transforms (`matrix`, `left`/`top`,
 * and parent scroll offsets).
 *
 * Unlike `getLocationInWindow(loc) + localXY`, this avoids adding an unrotated window origin to a
 * rotated/scaled local touch point (which otherwise injects `+fingerY * sin(theta)` drift during
 * rotated drags). Falls back to screen-space raw coordinates when [v] is not a descendant of
 * [rootView] (e.g., hoisted modal/sheet dialogs).
 */
/**
 * Maps a touch point `(localX, localY)` in [v]'s local coordinate space into [ancestor]'s
 * unrotated coordinate space (in pixels), writing `(x, y)` into [outPts] with zero allocations.
 * Returns `false` if [v] is not a descendant of [ancestor].
 */
internal fun mapViewPointToAncestorPxInto(
    v: View,
    ancestor: View,
    localX: Float,
    localY: Float,
    outPts: FloatArray,
): Boolean {
    outPts[0] = localX
    outPts[1] = localY
    var cur: View = v
    while (cur !== ancestor) {
        val anim = BakeStickyHelper.activeAnimationMatrix(cur) ?: cur.animationMatrix
        if (anim != null && !anim.isIdentity) {
            anim.mapPoints(outPts)
        }
        if (!cur.matrix.isIdentity) {
            cur.matrix.mapPoints(outPts)
        }
        outPts[0] += cur.left.toFloat()
        outPts[1] += cur.top.toFloat()
        val p = cur.parent as? View ?: return false
        outPts[0] -= p.scrollX.toFloat()
        outPts[1] -= p.scrollY.toFloat()
        cur = p
    }
    return true
}

internal fun mapViewPointToAncestorPx(
    v: View,
    ancestor: View,
    localX: Float,
    localY: Float,
): Pair<Float, Float>? {
    val pts = FloatArray(2)
    return if (mapViewPointToAncestorPxInto(v, ancestor, localX, localY, pts)) {
        pts[0] to pts[1]
    } else {
        null
    }
}

internal fun mapViewTouchToRootPx(
    v: View,
    rootView: View?,
    localX: Float,
    localY: Float,
    rawX: Float? = null,
    rawY: Float? = null,
): Pair<Float, Float> {
    if (rootView != null) {
        mapViewPointToAncestorPx(v, rootView, localX, localY)?.let { return it }
    }
    if (rawX != null && rawY != null) {
        if (rootView != null) {
            val rootLoc = IntArray(2)
            rootView.getLocationOnScreen(rootLoc)
            return (rawX - rootLoc[0]) to (rawY - rootLoc[1])
        }
        return rawX to rawY
    }
    val loc = IntArray(2)
    v.getLocationInWindow(loc)
    val (rx, ry) = if (rootView != null) {
        val rootLoc = IntArray(2)
        rootView.getLocationInWindow(rootLoc)
        rootLoc[0] to rootLoc[1]
    } else {
        0 to 0
    }
    return ((loc[0] - rx) + localX) to ((loc[1] - ry) + localY)
}

internal fun BakeViewHost.dispatchPointerDown(node: Long, pointerId: Int, extra: Any?, eventTime: Long) {
    if (isPreventDefaultFlagged(dispatchEventFlags(node, "pointerdown", pointerId.toDouble(), extra))) {
        preventedDownTime = eventTime
    }
}

/**
 * A hovering mouse or stylus over the root view (`ev` in `BakeNativeRootView` coordinates):
 * hit-tests in container space, then converts `clientX`/`clientY` into OS window dp (subtracting
 * `pageScrollView`'s offset inside `BakeNativeRootView` and adding the root's OS window origin) so
 * hover agrees 1:1 with touch, `getBoundingClientRect()`, and `measureInWindow()`.
 */
internal fun BakeViewHost.routeHover(ev: MotionEvent, rootWidth: Int, rootHeight: Int) {
    val page = rootViewProvider?.invoke() ?: return
    val container = page.parent as? ViewGroup ?: return
    val x = ev.x
    val y = ev.y
    val node = when (ev.actionMasked) {
        MotionEvent.ACTION_HOVER_ENTER -> {
            refreshCachedRootWindowOrigin()
            val view = pointerViewAt(container, x, y)
            view?.let { viewNodePtrs[it] } ?: 0L
        }
        MotionEvent.ACTION_HOVER_MOVE -> {
            val view = pointerViewAt(container, x, y)
            view?.let { viewNodePtrs[it] } ?: 0L
        }
        MotionEvent.ACTION_HOVER_EXIT -> {
            if (x >= 0f && y >= 0f && x < rootWidth && y < rootHeight) return
            0L
        }
        else -> return
    }
    val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
    computeContainerPointerClientDpInto(
        evXPx = x,
        evYPx = y,
        pageLeftPx = page.left,
        pageTopPx = page.top,
        rootOriginXDp = cachedRootOriginXDp,
        rootOriginYDp = cachedRootOriginYDp,
        density = density,
        out = pointerClientDpScratch,
    )
    val extra = buildPointerEventPayload(
        pointerId = 1,
        clientXDp = pointerClientDpScratch[0],
        clientYDp = pointerClientDpScratch[1],
        scrollXPx = sxPx,
        scrollYPx = syPx,
        density = density,
        buttons = 0,
        pointerType = "mouse",
        eventTimeMs = ev.eventTime,
    )
    if (node != hoverPointerNode) {
        hoverPointerNode = node
        onDispatchEvent(node, "pointerover", 1.0, extra)
    }
    if (node != 0L) onDispatchEvent(node, "pointermove", 1.0, extra)
}

/**
 * A hovering mouse or stylus inside a hoisted `<Modal>` Dialog container (full OS window from
 * `(0, 0)`): hit-tests in the modal container and reports OS window dp without page scroll or
 * page root origin.
 */
internal fun BakeViewHost.routeModalHover(modalContainer: ViewGroup, ev: MotionEvent) {
    val x = ev.x
    val y = ev.y
    val node = when (ev.actionMasked) {
        MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
            val view = pointerViewAt(modalContainer, x, y)
            view?.let { viewNodePtrs[it] } ?: 0L
        }
        MotionEvent.ACTION_HOVER_EXIT -> {
            if (x >= 0f && y >= 0f && x < modalContainer.width && y < modalContainer.height) return
            0L
        }
        else -> return
    }
    computeModalPointerClientDpInto(x, y, density, pointerClientDpScratch)
    val extra = buildPointerEventPayload(
        pointerId = 1,
        clientXDp = pointerClientDpScratch[0],
        clientYDp = pointerClientDpScratch[1],
        scrollXPx = 0,
        scrollYPx = 0,
        density = density,
        buttons = 0,
        pointerType = "mouse",
        eventTimeMs = ev.eventTime,
    )
    if (node != hoverPointerNode) {
        hoverPointerNode = node
        onDispatchEvent(node, "pointerover", 1.0, extra)
    }
    if (node != 0L) onDispatchEvent(node, "pointermove", 1.0, extra)
}

/**
 * A mouse wheel or trackpad scroll over the root view (`ev` in its coordinates): sends a
 * cancelable `wheel` (CSS pixels, DOM signs: positive deltaY scrolls down, as Chromium on
 * Android scales the axes) to the nearest view with `wheel` listeners under it, before any
 * view scrolls. Returns whether a listener called preventDefault(): the scroll does not happen.
 */
internal fun BakeViewHost.routeWheel(ev: MotionEvent, scrollFactorX: Float, scrollFactorY: Float): Boolean {
    if (ev.actionMasked != MotionEvent.ACTION_SCROLL || wheelViews.isEmpty()) return false
    val page = rootViewProvider?.invoke() ?: return false
    val container = page.parent as? ViewGroup ?: return false
    val view = wheelViewAt(container, ev.x, ev.y) ?: return false
    val node = viewNodePtrs[view] ?: return false
    refreshCachedRootWindowOrigin()
    computeContainerPointerClientDpInto(
        evXPx = ev.x,
        evYPx = ev.y,
        pageLeftPx = page.left,
        pageTopPx = page.top,
        rootOriginXDp = cachedRootOriginXDp,
        rootOriginYDp = cachedRootOriginYDp,
        density = density,
        out = pointerClientDpScratch,
    )
    val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
    val extra = buildWheelEventPayload(
        xPx = ev.x,
        yPx = ev.y,
        axisHScroll = ev.getAxisValue(MotionEvent.AXIS_HSCROLL),
        axisVScroll = ev.getAxisValue(MotionEvent.AXIS_VSCROLL),
        scrollFactorX = scrollFactorX,
        scrollFactorY = scrollFactorY,
        scrollXPx = sxPx,
        scrollYPx = syPx,
        density = density,
        eventTimeMs = ev.eventTime,
        clientXDp = pointerClientDpScratch[0],
        clientYDp = pointerClientDpScratch[1],
    )
    return isPreventDefaultFlagged(dispatchEventFlags(node, "wheel", 0.0, extra))
}

/** The view with `wheel` listeners nearest above the topmost view under `(x, y)`. */
private fun BakeViewHost.wheelViewAt(parent: ViewGroup, x: Float, y: Float): View? =
    hitTestMatchingView(parent, x, y) { wheelViews.containsKey(it) }

/** The view with pointer handlers nearest above the topmost view under `(x, y)`. */
private fun BakeViewHost.pointerViewAt(parent: ViewGroup, x: Float, y: Float): View? =
    hitTestMatchingView(parent, x, y) { pointerViews.containsKey(it) }

internal fun BakeViewHost.setHandlersImpl(view: View, nodePtr: Long, mask: Int) {
    // The root ScrollView owns scrolling and its listener. Never intercept its touches.
    if (view === rootViewProvider?.invoke()) return
    if (nodePtr != 0L) {
        val previous = viewNodePtrs[view]
        if (previous != null && previous != nodePtr) handlerBindings.remove(previous)
        nodeViews[nodePtr and BakeViewHost.NODE_KEY_MASK] = WeakReference(view)
        viewNodePtrs[view] = nodePtr
        if (mask == 0) handlerBindings.remove(nodePtr)
        else if (previous != nodePtr || nodePtr !in handlerBindings) {
            handlerBindings[nodePtr] = BakeViewHost.HandlerBinding(nodePtr)
        }
    }
    BakeTouchAction.set(view, mask)
    if (view is BakeScroll) view.boxPassesTouches = hasHandlerFlag(mask, HANDLER_SCROLL_BOX_NONE)
    val hasPress = hasHandlerFlag(mask, HANDLER_PRESS)
    if (view !is BakeHeaderView && view !is BakeTabBarView && view !is BakeControlView) {
        if (hasPress) {
            view.isClickable = true
            view.setOnClickListener {
                onDispatchEvent(nodePtr, "press", 0.0, null)
            }
        } else if (view !is BakeNativeCustomView) {
            view.setOnClickListener(null)
            view.isClickable = false
        }
    }

    val wantsPointer = wantsPointerHandler(mask)
    if (wantsPointer) pointerViews[view] = true else pointerViews.remove(view)
    if (wantsWheelHandler(mask)) wheelViews[view] = true else wheelViews.remove(view)
    val blocksScroll = blocksScrollHandler(mask)
    val consumesTouch = touchListenerConsumesEvent(mask)
    val trackPress = hasPress && view is BakeView
    if (!consumesTouch && !trackPress) pointerTapTrackers.remove(view)
    if (trackPress || wantsTouchListener(mask)) {
        view.setOnTouchListener { v, ev ->
            if (blocksScroll) {
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE ->
                        v.parent?.requestDisallowInterceptTouchEvent(true)
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                        v.parent?.requestDisallowInterceptTouchEvent(false)
                }
            }
            val tap = (trackPress || consumesTouch) && trackTap(v, ev)
            if (wantsPointer) {
                dispatchPointerTouchEvent(v, ev, nodePtr)
            }
            if (consumesTouch && tap && v.isAttachedToWindow && v.visibility == View.VISIBLE && !v.isClickable) {
                val ancestor = findPressableAncestor(v)
                if (ancestor != null && isLiftInsideViewOrAncestor(v, ancestor, ev.x, ev.y)) {
                    ancestor.performClick()
                }
            }
            // With no scrolling ancestor to intercept, Android clicks even a
            // screen-length drag inside a large Pressable (e.g. a modal scrim).
            if (trackPress && ev.actionMasked == MotionEvent.ACTION_UP && !tap) {
                val cancel = MotionEvent.obtainNoHistory(ev)
                cancel.action = MotionEvent.ACTION_CANCEL
                try { v.onTouchEvent(cancel) } finally { cancel.recycle() }
                return@setOnTouchListener true
            }
            consumesTouch
        }
    } else {
        view.setOnTouchListener(null)
    }

    bindViewSpecificHandlers(view, nodePtr, mask)
}

internal fun isLiftInsideViewOrAncestor(v: View, ancestor: View, localX: Float, localY: Float): Boolean {
    if (isPointInBounds(localX, localY, v.width, v.height)) return true
    val (ax, ay) = mapViewPointToAncestorPx(v, ancestor, localX, localY) ?: return false
    return isPointInBounds(ax, ay, ancestor.width, ancestor.height)
}

internal fun BakeViewHost.findPressableAncestor(view: View): View? {
    val rootView = rootViewProvider?.invoke()
    var cur = view.parent
    while (cur is View) {
        if (cur === rootView || cur is BakeNativeRootView) return null
        if (cur.visibility != View.VISIBLE) return null
        if (cur.isClickable) {
            return if (cur.isEnabled && cur.hasOnClickListeners() && viewNodePtrs.containsKey(cur)) {
                cur
            } else {
                null
            }
        }
        // Stop at modal boundary (after allowing a clickable BakeModalView itself above)
        // or once we leave BakeNative-managed views (e.g. Dialog FrameLayout / brownfield host).
        if (cur is BakeModalView) return null
        if (cur !is BakeFramedView && cur !is BakeNativeCustomView && !viewNodePtrs.containsKey(cur)) {
            if (cur.parent !is BakeRecyclerList) return null
        }
        cur = cur.parent
    }
    return null
}

private fun BakeViewHost.trackTap(v: View, ev: MotionEvent): Boolean {
    val tracker = pointerTapTrackers.getOrPut(v) { PointerTapTracker(touchSlopPx) }
    return when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
            val nonPrimaryButton = ev.buttonState != 0 && ev.buttonState != MotionEvent.BUTTON_PRIMARY
            if (nonPrimaryButton) {
                tracker.onCancel()
            } else {
                tracker.onDown(ev.getPointerId(ev.actionIndex), ev.rawX, ev.rawY)
            }
            false
        }
        MotionEvent.ACTION_POINTER_DOWN -> {
            tracker.onSecondaryPointerDown()
            false
        }
        MotionEvent.ACTION_MOVE -> {
            if (ev.pointerCount > 0) {
                tracker.onMove(ev.getPointerId(0), ev.rawX, ev.rawY)
            }
            false
        }
        MotionEvent.ACTION_UP -> {
            tracker.onUp(ev.getPointerId(ev.actionIndex), ev.rawX, ev.rawY)
        }
        MotionEvent.ACTION_CANCEL -> {
            tracker.onCancel()
            false
        }
        else -> false
    }
}

private fun BakeViewHost.dispatchPointerTouchEvent(v: View, ev: MotionEvent, nodePtr: Long) {
    val evType = when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> "pointerdown"
        MotionEvent.ACTION_MOVE -> "pointermove"
        MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> "pointerup"
        MotionEvent.ACTION_CANCEL -> "pointercancel"
        else -> return
    }
    if (evType == "pointerdown") {
        refreshCachedRootWindowOrigin()
    }
    val rootView = rootViewProvider?.invoke()
    val modalContainer = modalContainerProvider?.invoke()
    val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
    val buttons = if (evType == "pointerup" || evType == "pointercancel") 0 else 1
    val allPointers = ev.actionMasked == MotionEvent.ACTION_MOVE ||
        ev.actionMasked == MotionEvent.ACTION_CANCEL
    val startIdx = if (allPointers) 0 else ev.actionIndex
    val endIdx = if (allPointers) ev.pointerCount else (startIdx + 1)
    for (i in startIdx until endIdx) {
        // The one mouse is pointer 1 and a "mouse", as on the web.
        val isMouse = ev.getToolType(i) == MotionEvent.TOOL_TYPE_MOUSE
        val pointerId = if (isMouse) 1 else ev.getPointerId(i)
        val localX = ev.getX(i)
        val localY = ev.getY(i)
        val inPage = rootView != null && mapViewPointToAncestorPxInto(v, rootView, localX, localY, pointerPointScratch)
        val scrollX: Int
        val scrollY: Int
        if (inPage) {
            computePagePointerClientDpInto(
                localInPageXPx = pointerPointScratch[0],
                localInPageYPx = pointerPointScratch[1],
                rootOriginXDp = cachedRootOriginXDp,
                rootOriginYDp = cachedRootOriginYDp,
                density = density,
                out = pointerClientDpScratch,
            )
            scrollX = sxPx
            scrollY = syPx
        } else if (modalContainer != null && mapViewPointToAncestorPxInto(v, modalContainer, localX, localY, pointerPointScratch)) {
            computeModalPointerClientDpInto(pointerPointScratch[0], pointerPointScratch[1], density, pointerClientDpScratch)
            scrollX = 0
            scrollY = 0
        } else if (v.rootView != null && mapViewPointToAncestorPxInto(v, v.rootView, localX, localY, pointerPointScratch)) {
            computeModalPointerClientDpInto(pointerPointScratch[0], pointerPointScratch[1], density, pointerClientDpScratch)
            scrollX = 0
            scrollY = 0
        } else {
            val rawX = if (Build.VERSION.SDK_INT >= 29) ev.getRawX(i) else if (i == 0) ev.rawX else null
            val rawY = if (Build.VERSION.SDK_INT >= 29) ev.getRawY(i) else if (i == 0) ev.rawY else null
            val winRoot = v.rootView
            if (rawX != null && rawY != null) {
                if (winRoot != null && winRoot.isAttachedToWindow) {
                    winRoot.getLocationOnScreen(refScreenLocScratch)
                    computeModalPointerClientDpInto(
                        rawX - refScreenLocScratch[0].toFloat(),
                        rawY - refScreenLocScratch[1].toFloat(),
                        density,
                        pointerClientDpScratch,
                    )
                } else {
                    computeModalPointerClientDpInto(rawX, rawY, density, pointerClientDpScratch)
                }
            } else {
                v.getLocationInWindow(pageScreenLocScratch)
                computeModalPointerClientDpInto(
                    pageScreenLocScratch[0].toFloat() + localX,
                    pageScreenLocScratch[1].toFloat() + localY,
                    density,
                    pointerClientDpScratch,
                )
            }
            scrollX = 0
            scrollY = 0
        }
        val cx = pointerClientDpScratch[0]
        val cy = pointerClientDpScratch[1]
        val extra = buildPointerEventPayload(
            pointerId = pointerId,
            clientXDp = cx,
            clientYDp = cy,
            scrollXPx = scrollX,
            scrollYPx = scrollY,
            density = density,
            buttons = buttons,
            pointerType = if (isMouse) "mouse" else "touch",
            eventTimeMs = ev.eventTime,
        )
        when (evType) {
            "pointerdown" -> {
                pointerMoves.down(pointerId, cx, cy)
            }
            "pointermove" -> if (!pointerMoves.moved(pointerId, cx, cy)) continue
            else -> pointerMoves.ended(pointerId)
        }
        if (evType == "pointerdown") {
            dispatchPointerDown(nodePtr, pointerId, extra, ev.eventTime)
        } else {
            onDispatchEvent(nodePtr, evType, pointerId.toDouble(), extra)
        }
    }
}
