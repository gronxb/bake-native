package com.bakenative

import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import java.lang.ref.WeakReference

/**
 * Maps a touch point `(localX, localY)` in [v]'s local coordinate space into [ancestor]'s
 * unrotated coordinate space (in pixels) by walking ancestor transforms (`matrix`, `left`/`top`,
 * and parent scroll offsets), writing `(x, y)` into [outPts] with zero allocations. Returns
 * `false` if [v] is not a descendant of [ancestor].
 *
 * Unlike `getLocationInWindow(loc) + localXY`, this avoids adding an unrotated window origin to a
 * rotated/scaled local touch point (which otherwise injects `+fingerY * sin(theta)` drift during
 * rotated drags).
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
        val anim = BakeStickyHelper.animationMatrix(cur)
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

internal fun BakeViewHost.dispatchPointerDown(node: Long, pointerId: Int, extra: Any?, eventTime: Long) {
    if (isPreventDefaultFlagged(dispatchEventFlags(node, "pointerdown", pointerId.toDouble(), extra))) {
        preventedDownTime = eventTime
    }
}

/**
 * A hovering mouse or stylus over the root view (`surfaceContainer == null`, `ev` in
 * `BakeNativeRootView` coordinates) or inside a hoisted `<Modal>` Dialog (`surfaceContainer != null`,
 * `ev` in full-window modal container coordinates): hit-tests in container space, converts
 * `clientX`/`clientY` into OS window dp, and adds root scroll to `pageX`/`pageY` per CSSOM View.
 */
internal fun BakeViewHost.routeHover(
    ev: MotionEvent,
    rootWidth: Int,
    rootHeight: Int,
    surfaceContainer: ViewGroup? = null,
) {
    val page = if (surfaceContainer == null) rootViewProvider?.invoke() ?: return else null
    val container = surfaceContainer ?: (page?.parent as? ViewGroup) ?: return
    val x = ev.x
    val y = ev.y
    val node = when (ev.actionMasked) {
        MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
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
    if (surfaceContainer != null) {
        computeModalPointerClientDpInto(x, y, density, pointerClientDpScratch)
    } else {
        readRootWindowOriginDp(rootOriginScratch)
        computeContainerPointerClientDpInto(
            evXPx = x,
            evYPx = y,
            pageLeftPx = page!!.left,
            pageTopPx = page.top,
            rootOriginXDp = rootOriginScratch[0],
            rootOriginYDp = rootOriginScratch[1],
            density = density,
            out = pointerClientDpScratch,
        )
    }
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
    readRootWindowOriginDp(rootOriginScratch)
    computeContainerPointerClientDpInto(
        evXPx = ev.x,
        evYPx = ev.y,
        pageLeftPx = page.left,
        pageTopPx = page.top,
        rootOriginXDp = rootOriginScratch[0],
        rootOriginYDp = rootOriginScratch[1],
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
    val relay = hasHandlerFlag(mask, HOST_PRESS_RELAY)
    val binding = if (nodePtr != 0L) {
        val previous = viewNodePtrs[view]
        if (previous != null && previous != nodePtr) handlerBindings.remove(previous)
        val current = if (previous == nodePtr) handlerBindings[nodePtr]?.takeIf { it.view.get() === view } else null
        val reference = current?.view ?: WeakReference(view)
        nodeViews[nodePtr and BakeViewHost.NODE_KEY_MASK] = reference
        viewNodePtrs[view] = nodePtr
        if (mask == 0) {
            handlerBindings.remove(nodePtr)
            null
        } else {
            val target = current ?: BakeViewHost.HandlerBinding(nodePtr, reference).also { handlerBindings[nodePtr] = it }
            target.relaysPress = relay
            target
        }
    } else null
    BakeTouchAction.set(view, mask)
    if (view is BakeScroll) {
        view.boxPassesTouches = hasHandlerFlag(mask, HANDLER_SCROLL_BOX_NONE)
        view.scrollsForKeyboard = hasHandlerFlag(mask, HANDLER_KEYBOARD_SCROLL)
        view.scrollLocked = hasHandlerFlag(mask, HOST_SCROLL_HELD)
    }
    // A lifted view can receive a tap for a logical parent. Android's clickable flag would
    // give that view a pressed look, a focus stop and an accessibility action of its own.
    val hasPress = !relay && hasHandlerFlag(mask, HANDLER_PRESS)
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
    // Native editors and scrollers still need their own onTouchEvent.
    val consumesTouch = if (relay) {
        view !is BakeScroll && view !is BakeRecyclerList && view !is BakeTextInput &&
            view !is BakeControlView && view !is BakeNativeCustomView
    } else touchListenerConsumesEvent(mask)
    val trackPress = hasPress && view is BakeView
    val tracksTap = relay || trackPress || consumesTouch || binding?.borrowedTap != null
    if (!tracksTap) pointerTapTrackers.remove(view)
    if (tracksTap || wantsTouchListener(mask)) {
        view.setOnTouchListener { v, ev ->
            // A scroller took this touch for itself. The root sends its pointer events.
            if (stoppedScroll(ev)) return@setOnTouchListener false
            if (blocksScroll) {
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE ->
                        v.parent?.requestDisallowInterceptTouchEvent(true)
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
                        v.parent?.requestDisallowInterceptTouchEvent(false)
                }
            }
            if (ev.actionMasked == MotionEvent.ACTION_DOWN && binding != null) {
                val target = when {
                    v.isClickable -> null
                    relay -> binding
                    consumesTouch -> findPressableAncestor(v)?.let { bindingOf(it) }
                    else -> null
                }
                binding.borrowedTap = target?.takeIf { it.relaysPress }
                binding.consumesTap = consumesTouch
            }
            val tap = tracksTap && trackTap(v, ev)
            val borrowed = binding?.borrowedTap
            // A view that gained a click while held must not start Android's native
            // pressed state or perform a second click on the same release.
            val consume = if (binding != null && borrowed != null) binding.consumesTap else consumesTouch
            if (binding != null &&
                (ev.actionMasked == MotionEvent.ACTION_CANCEL || ev.actionMasked == MotionEvent.ACTION_UP)
            ) {
                binding.borrowedTap = null
                binding.consumesTap = false
            }
            if (wantsPointer) {
                dispatchPointerTouchEvent(v, ev, nodePtr)
            }
            if (tap && v.isAttachedToWindow && v.visibility == View.VISIBLE) {
                if (borrowed != null) finishBorrowedTap(borrowed, ev)
                else if (consumesTouch && !v.isClickable) forwardTap(v, ev)
            }
            if (v is BakeScroll) {
                // Even when its content fits and Android would drop the down, the box
                // still needs the lift. Give the scroller each event exactly once.
                if (borrowed != null && !v.boxPassesTouches) {
                    v.onTouchEvent(ev)
                    return@setOnTouchListener true
                }
                // It ends its drag and coasts with the lift, so it does not click by itself. Posted, as Android does, and
                // dropped as there when a commit came first that took the box or its press away.
                if (hasPress && tap && borrowed == null) {
                    v.post { if (v.isAttachedToWindow && v.isClickable && viewNodePtrs[v] == nodePtr) v.performClick() }
                }
                return@setOnTouchListener consume
            }
            // With no scrolling ancestor to intercept, Android clicks even a
            // screen-length drag inside a large Pressable (e.g. a modal scrim).
            if (trackPress && borrowed == null && ev.actionMasked == MotionEvent.ACTION_UP && !tap) {
                val cancel = MotionEvent.obtainNoHistory(ev)
                cancel.action = MotionEvent.ACTION_CANCEL
                try { v.onTouchEvent(cancel) } finally { cancel.recycle() }
                return@setOnTouchListener true
            }
            consume
        }
    } else {
        view.setOnTouchListener(null)
    }

    bindViewSpecificHandlers(view, nodePtr, if (relay) mask and (HANDLER_PRESS or HOST_PRESS_RELAY).inv() else mask)
}

private fun BakeViewHost.finishBorrowedTap(binding: BakeViewHost.HandlerBinding, event: MotionEvent) {
    val target = binding.view.get() ?: return
    if (!target.isAttachedToWindow || target.visibility != View.VISIBLE || !target.isEnabled) return
    if (bindingOf(target) !== binding) return
    // The core resolves both ends using the original touch, including a lift across the edge.
    onDispatchEvent(binding.nodePtr, "press", -1.0 - event.downTime.toDouble(), null)
}

private fun BakeViewHost.forwardTap(view: View, event: MotionEvent) {
    val target = findPressableAncestor(view) ?: return
    if (!isLiftInsideViewOrAncestor(view, target, event.x, event.y)) return
    if (target.isClickable) {
        target.performClick()
    } else {
        // A relay added during the touch has no stored down in the core.
        val binding = bindingOf(target) ?: return
        if (binding.relaysPress) onDispatchEvent(binding.nodePtr, "press", 0.0, null)
    }
}

private fun BakeViewHost.bindingOf(view: View): BakeViewHost.HandlerBinding? {
    // Reuse the boxed ID from the view map when indexing the binding map.
    val id = viewNodePtrs[view]
    return if (id == null) null else handlerBindings[id]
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
        // A pointer-only descendant consumed the touch. Stop at the same binding that
        // would have received the tap had that descendant left it to this view.
        if (cur.isEnabled && bindingOf(cur)?.relaysPress == true) return cur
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

/**
 * Writes `(localX, localY)` px in [v] as `clientX`/`clientY` dp into [BakeViewHost.pointerClientDpScratch].
 * [readOrigin] once per MotionEvent: a Brownfield parent that moves or scrolls the root mid-drag
 * never leaves coordinates stale.
 */
internal fun BakeViewHost.readPointerClientDp(v: View, localX: Float, localY: Float, readOrigin: Boolean) {
    val rootView = rootViewProvider?.invoke()
    val modalContainer = modalContainerProvider?.invoke()
    val inPage = rootView != null && mapViewPointToAncestorPxInto(v, rootView, localX, localY, pointerPointScratch)
    if (inPage) {
        if (readOrigin) readRootWindowOriginDp(rootOriginScratch)
        computePagePointerClientDpInto(
            localInPageXPx = pointerPointScratch[0],
            localInPageYPx = pointerPointScratch[1],
            rootOriginXDp = rootOriginScratch[0],
            rootOriginYDp = rootOriginScratch[1],
            density = density,
            out = pointerClientDpScratch,
        )
    } else if (modalContainer != null && mapViewPointToAncestorPxInto(v, modalContainer, localX, localY, pointerPointScratch)) {
        computeModalPointerClientDpInto(pointerPointScratch[0], pointerPointScratch[1], density, pointerClientDpScratch)
    } else {
        // Outside the page and the modal container: a fixed view, or another dialog window (a
        // sheet) that may start anywhere on the screen. Go through the screen into page
        // coordinates, so the point gets the same window origin as a page touch.
        val windowRoot = v.rootView
        mapViewPointToAncestorPxInto(v, windowRoot, localX, localY, pointerPointScratch)
        if (rootView != null && rootView.isAttachedToWindow && windowRoot.isAttachedToWindow) {
            if (readOrigin) readRootWindowOriginDp(rootOriginScratch)
            windowRoot.getLocationOnScreen(refScreenLocScratch)
            rootView.getLocationOnScreen(pageScreenLocScratch)
            computePagePointerClientDpInto(
                localInPageXPx = pointerPointScratch[0] + (refScreenLocScratch[0] - pageScreenLocScratch[0]),
                localInPageYPx = pointerPointScratch[1] + (refScreenLocScratch[1] - pageScreenLocScratch[1]),
                rootOriginXDp = rootOriginScratch[0],
                rootOriginYDp = rootOriginScratch[1],
                density = density,
                out = pointerClientDpScratch,
            )
        } else {
            computeModalPointerClientDpInto(pointerPointScratch[0], pointerPointScratch[1], density, pointerClientDpScratch)
        }
    }
}

internal fun BakeViewHost.dispatchPointerTouchEvent(v: View, ev: MotionEvent, nodePtr: Long) {
    val evType = when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> "pointerdown"
        MotionEvent.ACTION_MOVE -> "pointermove"
        MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> "pointerup"
        MotionEvent.ACTION_CANCEL -> "pointercancel"
        else -> return
    }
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
        readPointerClientDp(v, localX, localY, readOrigin = i == startIdx)
        val cx = pointerClientDpScratch[0]
        val cy = pointerClientDpScratch[1]
        // Per CSSOM View, pageX/Y = clientX/Y + viewport scroll offset for every element
        // (including fixed views and hoisted modals).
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
