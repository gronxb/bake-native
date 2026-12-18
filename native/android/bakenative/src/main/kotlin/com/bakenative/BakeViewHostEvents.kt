package com.bakenative

import android.graphics.Matrix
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
internal fun mapViewPointToAncestorPx(
    v: View,
    ancestor: View,
    localX: Float,
    localY: Float,
): Pair<Float, Float>? {
    val pts = floatArrayOf(localX, localY)
    var cur: View = v
    while (cur !== ancestor) {
        val anim = BakeStickyHelper.activeAnimationMatrix(cur) ?: cur.animationMatrix
        if (anim != null && !anim.isIdentity) {
            anim.mapPoints(pts)
        }
        if (!cur.matrix.isIdentity) {
            cur.matrix.mapPoints(pts)
        }
        pts[0] += cur.left.toFloat()
        pts[1] += cur.top.toFloat()
        val p = cur.parent as? View ?: return null
        pts[0] -= p.scrollX.toFloat()
        pts[1] -= p.scrollY.toFloat()
        cur = p
    }
    return pts[0] to pts[1]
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

/**
 * A press on the page that no element with pointer handlers sent: the page root's node hears it
 * (the document's pointerdown listeners) when no view with pointer handlers lies under it, as
 * the other hosts send a press to the nearest node with pointer handlers. The root view calls
 * this with `ev` in its own coordinates (the page root's parent), after its children had the
 * event: a child that consumed the touch (a ScrollView, a button) keeps it from every
 * OnTouchListener above it.
 */
internal fun BakeViewHost.routePagePointerDown(ev: MotionEvent) {
    val action = ev.actionMasked
    if (action != MotionEvent.ACTION_DOWN && action != MotionEvent.ACTION_POINTER_DOWN) return
    val node = pagePointerNode
    val page = rootViewProvider?.invoke() ?: return
    val container = page.parent as? ViewGroup ?: return
    if (node == 0L) return
    val i = ev.actionIndex
    val pointerId = ev.getPointerId(i)
    if (elementDownTime == ev.eventTime && elementDownPointer == pointerId) return
    val pt = floatArrayOf(ev.getX(i), ev.getY(i))
    // Not a press on a view drawn above the page (an overlay, the top layer).
    if (childAt(container, pt) !== page) return
    val pageX = pt[0]
    val pageY = pt[1]
    if (page is ViewGroup && pointerViewAt(page, pt) != null) return
    val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
    val extra = buildPointerEventPayload(
        pointerId = pointerId,
        clientXDp = pageX / density,
        clientYDp = pageY / density,
        scrollXPx = sxPx,
        scrollYPx = syPx,
        density = density,
        buttons = 1,
        pointerType = "touch",
        eventTimeMs = ev.eventTime,
    )
    dispatchPointerDown(node, pointerId, extra, ev.eventTime)
}

internal fun BakeViewHost.dispatchPointerDown(node: Long, pointerId: Int, extra: Any?, eventTime: Long) {
    if (isPreventDefaultFlagged(dispatchEventFlags(node, "pointerdown", pointerId.toDouble(), extra))) {
        preventedDownTime = eventTime
    }
}

/**
 * A hovering mouse or stylus over the root view (`ev` in its coordinates, which are the page
 * container's): reports the nearest node with pointer handlers under it as `pointerover`
 * when that changes (0: over none), then a `pointermove` to it, as the desktop host does. The
 * renderer sends the boundary events from it. A touch has no hover: the renderer enters and
 * leaves around its press. An exit inside the root view (a button press turns the hover into a
 * touch stream) is not a leave.
 */
internal fun BakeViewHost.routeHover(ev: MotionEvent, rootWidth: Int, rootHeight: Int) {
    val page = rootViewProvider?.invoke() ?: return
    val container = page.parent as? ViewGroup ?: return
    val x = ev.x
    val y = ev.y
    val node = when (ev.actionMasked) {
        MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
            val pt = floatArrayOf(x, y)
            val view = pointerViewAt(container, pt)
            when {
                view != null -> viewNodePtrs[view] ?: 0L
                childAt(container, floatArrayOf(x, y)) === page -> pagePointerNode
                else -> 0L
            }
        }
        MotionEvent.ACTION_HOVER_EXIT -> {
            if (x >= 0f && y >= 0f && x < rootWidth && y < rootHeight) return
            0L
        }
        else -> return
    }
    val (sxPx, syPx) = rootScrollProvider?.invoke() ?: (0 to 0)
    val extra = buildPointerEventPayload(
        pointerId = 1,
        clientXDp = x / density,
        clientYDp = y / density,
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
 * A mouse wheel or trackpad scroll over the root view (`ev` in its coordinates): sends a
 * cancelable `wheel` (CSS pixels, DOM signs: positive deltaY scrolls down, as Chromium on
 * Android scales the axes) to the nearest view with `wheel` listeners under it, before any
 * view scrolls. Returns whether a listener called preventDefault(): the scroll does not happen.
 */
internal fun BakeViewHost.routeWheel(ev: MotionEvent, scrollFactorX: Float, scrollFactorY: Float): Boolean {
    if (ev.actionMasked != MotionEvent.ACTION_SCROLL || wheelViews.isEmpty()) return false
    val page = rootViewProvider?.invoke() ?: return false
    val container = page.parent as? ViewGroup ?: return false
    val view = wheelViewAt(container, floatArrayOf(ev.x, ev.y)) ?: return false
    val node = viewNodePtrs[view] ?: return false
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
    )
    return isPreventDefaultFlagged(dispatchEventFlags(node, "wheel", 0.0, extra))
}

/** The view with `wheel` listeners nearest above the topmost view under `pt`. */
private fun BakeViewHost.wheelViewAt(parent: ViewGroup, pt: FloatArray): View? {
    val child = childAt(parent, pt) ?: return null
    val inner = if (child is ViewGroup) wheelViewAt(child, pt) else null
    return inner ?: child.takeIf { wheelViews.containsKey(it) }
}

/**
 * The topmost visible child of `parent` under `pt` (in `parent`'s coordinates), as ViewGroup
 * hit-tests a touch; `pt` becomes the point in the child's coordinates.
 */
private fun childAt(parent: ViewGroup, pt: FloatArray): View? {
    val local = FloatArray(2)
    for (c in parent.childCount - 1 downTo 0) {
        val child = parent.getChildAt(c)
        if (child.visibility != View.VISIBLE) continue
        local[0] = pt[0] + parent.scrollX - child.left
        local[1] = pt[1] + parent.scrollY - child.top
        if (!child.matrix.isIdentity) {
            val inverse = Matrix()
            if (child.matrix.invert(inverse)) inverse.mapPoints(local)
        }
        if (local[0] >= 0f && local[1] >= 0f && local[0] < child.width && local[1] < child.height) {
            pt[0] = local[0]
            pt[1] = local[1]
            return child
        }
    }
    return null
}

/** The view with pointer handlers nearest above the topmost view under `pt`. */
private fun BakeViewHost.pointerViewAt(parent: ViewGroup, pt: FloatArray): View? {
    val child = childAt(parent, pt) ?: return null
    val inner = if (child is ViewGroup) pointerViewAt(child, pt) else null
    return inner ?: child.takeIf { pointerViews.containsKey(it) }
}

internal fun BakeViewHost.setHandlersImpl(view: View, nodePtr: Long, mask: Int) {
    // The page root (the root node's view, a ScrollView the root view owns and listens to):
    // only its pointer handlers, which `routePagePointerDown` serves.
    if (view === rootViewProvider?.invoke()) {
        pagePointerNode = if (wantsPointerHandler(mask)) nodePtr else 0L
        return
    }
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
    if (!consumesTouch) pointerTapTrackers.remove(view)
    if (wantsTouchListener(mask)) {
        view.setOnTouchListener { v, ev ->
            if (blocksScroll) {
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE ->
                        v.parent?.requestDisallowInterceptTouchEvent(true)
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                        v.parent?.requestDisallowInterceptTouchEvent(false)
                }
            }
            val shouldClickAncestor = if (consumesTouch) trackPointerOnlyTap(v, ev) else false
            if (wantsPointer) {
                dispatchPointerTouchEvent(v, ev, nodePtr)
            }
            if (shouldClickAncestor && v.isAttachedToWindow && v.visibility == View.VISIBLE && !v.isClickable) {
                val ancestor = findPressableAncestor(v)
                if (ancestor != null && isLiftInsideViewOrAncestor(v, ancestor, ev.x, ev.y)) {
                    ancestor.performClick()
                }
            }
            // If clickable (HANDLER_PRESS), let View.onTouchEvent also run so click fires
            // while still keeping the gesture active for move/up/cancel.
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

private fun BakeViewHost.trackPointerOnlyTap(v: View, ev: MotionEvent): Boolean {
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
    val rootView = rootViewProvider?.invoke()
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
        val rawX = if (Build.VERSION.SDK_INT >= 29) {
            ev.getRawX(i)
        } else if (i == 0) {
            ev.rawX
        } else {
            null
        }
        val rawY = if (Build.VERSION.SDK_INT >= 29) {
            ev.getRawY(i)
        } else if (i == 0) {
            ev.rawY
        } else {
            null
        }
        val (rxPx, ryPx) = mapViewTouchToRootPx(v, rootView, ev.getX(i), ev.getY(i), rawX, rawY)
        val cx = rxPx / density
        val cy = ryPx / density
        val extra = buildPointerEventPayload(
            pointerId = pointerId,
            clientXDp = cx,
            clientYDp = cy,
            scrollXPx = sxPx,
            scrollYPx = syPx,
            density = density,
            buttons = buttons,
            pointerType = if (isMouse) "mouse" else "touch",
            eventTimeMs = ev.eventTime,
        )
        when (evType) {
            "pointerdown" -> {
                elementDownTime = ev.eventTime
                elementDownPointer = pointerId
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

private fun BakeViewHost.bindViewSpecificHandlers(view: View, nodePtr: Long, mask: Int) {
    when (view) {
        is BakeRecyclerList -> {
            activeLists.add(view)
            view.onSlotRow = { slotIdx, row -> onSetListSlotRow(nodePtr, slotIdx, row) }
            view.onSlotLayout = { slotIdx, row, xDp, yDp ->
                val layoutCb = onSetListSlotLayout
                if (layoutCb != null) {
                    layoutCb(nodePtr, slotIdx, row, xDp, yDp)
                } else {
                    onSetListSlotRow(nodePtr, slotIdx, row)
                }
            }
            view.onContentSize = { widthDp, heightDp ->
                onSetListContentSize(nodePtr, widthDp, heightDp)
            }
            view.onScrollOffset = { xDp, yDp -> onSetScrollOffset(nodePtr, xDp, yDp) }
            if (hasHandlerFlag(mask, HANDLER_SCROLL)) {
                view.setBindHandlers(
                    onBind = { slotIdx, rowPos ->
                        onDispatchEvent(nodePtr, "bind", packListBindPayload(slotIdx, rowPos), null)
                    },
                    onUnbind = if (hasHandlerFlag(mask, HANDLER_LIST_BIND_ONLY)) null else { slotIdx ->
                        onDispatchEvent(nodePtr, "unbind", slotIdx.toDouble(), null)
                    },
                )
                view.onScrollEvent = { xDp, yDp, contentW, contentH, viewportW, viewportH, isAtEnd ->
                    val payloadJson = buildListScrollEventPayloadJson(
                        xDp, yDp, contentW, contentH, viewportW, viewportH, isAtEnd,
                    )
                    onDispatchEvent(nodePtr, "scroll", yDp.toDouble(), payloadJson)
                }
            } else {
                view.setBindHandlers(null, null)
                view.onScrollEvent = null
            }
        }
        is BakeScroll -> {
            view.scrollLimit = onScrollLimit?.let { limit -> { horizontal -> limit(nodePtr, horizontal) } }
            val dispatchNodeScroll = hasHandlerFlag(mask, HANDLER_SCROLL)
            view.setScrollDetailHandler { xDp, yDp, heightDp ->
                onSetScrollOffset(nodePtr, xDp, yDp)
                onDispatchHostEvent(
                    "scroll",
                    linkedMapOf<String, Any?>(
                        "x" to xDp.toDouble(),
                        "y" to yDp.toDouble(),
                        "height" to heightDp.toDouble(),
                    ),
                )
                if (dispatchNodeScroll) {
                    onDispatchEvent(
                        nodePtr,
                        "scroll",
                        yDp.toDouble(),
                        linkedMapOf<String, Any?>("x" to xDp.toDouble(), "y" to yDp.toDouble()),
                    )
                }
            }
            view.setScrollHandler(null)
        }
        is BakeTextInput -> {
            view.setSoftEditDispatcher(
                if (nodePtr != 0L) {
                    { type, payload, extra -> dispatchEventFlags(nodePtr, type, payload, extra) }
                } else null,
            )
            view.setInputHandler(
                if (hasHandlerFlag(mask, HANDLER_INPUT)) {
                    { txt -> onDispatchEvent(nodePtr, "input", 0.0, txt) }
                } else null,
            )
            view.setChangeHandler(
                if (hasHandlerFlag(mask, HANDLER_CHANGE)) {
                    { txt -> onDispatchEvent(nodePtr, "change", 0.0, txt) }
                } else null,
            )
            view.setFocusHandlers(
                onFocus = if (hasHandlerFlag(mask, HANDLER_FOCUS)) {
                    { onDispatchEvent(nodePtr, "focus", 0.0, null) }
                } else null,
                onBlur = if (hasHandlerFlag(mask, HANDLER_BLUR)) {
                    { onDispatchEvent(nodePtr, "blur", 0.0, null) }
                } else null,
            )
            view.setKeyDownHandler(
                if (nodePtr != 0L && (hasHandlerFlag(mask, HANDLER_KEY) || mask != 0)) {
                    { extra -> onDispatchEvent(nodePtr, "keydown", 13.0, extra) }
                } else null,
            )
            view.setSubmitHandler(
                if (hasHandlerFlag(mask, HANDLER_SUBMIT)) {
                    { txt -> onDispatchEvent(nodePtr, "submit", 0.0, txt) }
                } else null,
            )
        }
        is BakeControlView -> {
            val hasPress = hasHandlerFlag(mask, HANDLER_PRESS)
            val hasChange = hasHandlerFlag(mask, HANDLER_CHANGE)
            val hasInput = hasHandlerFlag(mask, HANDLER_INPUT)
            view.setControlPressHandler(
                if (nodePtr != 0L) {
                    { isChecked ->
                        val flags = dispatchEventFlags(
                            nodePtr,
                            "press",
                            if (isChecked) 1.0 else 0.0,
                            linkedMapOf<String, Any?>("checked" to isChecked),
                        )
                        !isPreventDefaultFlagged(flags)
                    }
                } else null,
            )
            view.setToggleInputHandler(
                if (nodePtr != 0L) {
                    { isChecked ->
                        onDispatchEvent(
                            nodePtr,
                            "input",
                            if (isChecked) 1.0 else 0.0,
                            if (isChecked) "true" else "false",
                        )
                    }
                } else null,
            )
            view.setToggleHandler(
                if (nodePtr != 0L) {
                    { isChecked ->
                        onDispatchEvent(
                            nodePtr,
                            "change",
                            if (isChecked) 1.0 else 0.0,
                            if (isChecked) "true" else "false",
                        )
                    }
                } else null,
            )
            view.bindOuterClick(
                hasPress = hasPress,
                onGenericPress = if (nodePtr != 0L && hasPress) {
                    { onDispatchEvent(nodePtr, "press", 0.0, null) }
                } else null,
            )
            view.setSliderHandlers(
                onInput = if (hasInput) {
                    { v -> onDispatchEvent(nodePtr, "input", v, v.toString()) }
                } else null,
                onChange = if (hasChange) {
                    { v -> onDispatchEvent(nodePtr, "change", v, v.toString()) }
                } else null,
            )
            view.setSelectHandler(
                if (hasChange) {
                    { idx, value -> onDispatchEvent(nodePtr, "change", idx.toDouble(), value) }
                } else null,
            )
        }
        is BakeSwitchView -> {
            if (hasHandlerFlag(mask, HANDLER_CHANGE)) {
                view.setToggleHandler { isChecked ->
                    onDispatchEvent(nodePtr, "change", if (isChecked) 1.0 else 0.0, null)
                }
            } else {
                view.setToggleHandler(null)
            }
        }
        is BakeHeaderView -> {
            view.setHeaderItemHandler(
                if (mask != 0) {
                    { itemId -> onDispatchEvent(nodePtr, "headeritem", 0.0, itemId) }
                } else null,
            )
        }
        is BakeTabBarView -> {
            view.setTabSelectHandler(
                if ((mask and (HANDLER_CHANGE or HANDLER_PRESS)) != 0) {
                    { idx, tabId -> onDispatchEvent(nodePtr, "tabselect", idx.toDouble(), tabId) }
                } else null,
            )
        }
        is BakeModalView -> {
            view.setDismissHandler(
                if (hasHandlerFlag(mask, HANDLER_DISMISS)) {
                    { onDispatchEvent(nodePtr, "dismiss", 0.0, null) }
                } else null,
            )
        }
        is BakeImageView -> {
            if (hasHandlerFlag(mask, HANDLER_LOAD)) {
                view.setLoadHandlers(
                    onLoad = { onDispatchEvent(nodePtr, "load", 0.0, null) },
                    onError = { msg -> onDispatchEvent(nodePtr, "error", 0.0, msg) },
                )
            } else {
                view.setLoadHandlers(null, null)
            }
        }
        is BakeVideoView -> {
            if (hasHandlerFlag(mask, HANDLER_LOAD)) {
                view.setMediaEventHandler { evType, detail ->
                    onDispatchEvent(nodePtr, evType, 0.0, detail)
                }
            } else {
                view.setMediaEventHandler(null)
            }
        }
    }
}
