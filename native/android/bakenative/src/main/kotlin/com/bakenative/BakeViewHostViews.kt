package com.bakenative

import android.view.View
import android.view.ViewGroup
import android.widget.ImageView

internal fun BakeViewHost.releaseViewResources(view: View) {
    // A detach can be a move. Count live chrome until the slot is retired.
    if (view is BakeHeaderView) headerViewCount--
    if (view is BakeTabBarView) tabBarViews.remove(view)
    if (view is BakeControlView) {
        view.onPick = null
        view.dismissPicker()
    }
    if (view is BakeImageView) view.releaseCallbacks()
    if (view is BakeWebView) {
        webViews.remove(view)
        view.end()
    }
    if (view is BakeScroll) {
        view.scrollLimit = null
        view.canReport = null
        view.setScrollDetailHandler(null)
    }
    view.bakeText?.let {
        it.directLine = null
        it.measuredLines = null
    }
    if (view is BakeTextBox) BakePointerPassThrough.clear(view.label)
    if (view is BakeTextInput) view.setFocusHandlers(null, null)
    if (view is BakeRecyclerList) {
        activeLists.remove(view)
        pendingListSyncs.remove(view)
        view.onSlotRow = null
        view.onSlotLayout = null
        view.onContentSize = null
        view.onScrollOffset = null
        view.onScrollEvent = null
    }
    listSlotParents.remove(view)
    if (view is BakeView) backdropBlurViews.remove(view)
    BakePointerPassThrough.clear(view)
    if (view is DefinedView<*>) view.setCustomEventEmitter(null)
    factoryPasses.remove(view)
    viewNodePtrs.remove(view)?.let { ptr ->
        handlerBindings.remove(ptr)
        nodeViews.remove(ptr and BakeViewHost.NODE_KEY_MASK)
    }
}

internal fun BakeViewHost.endWebViews() {
    for (view in webViews) view.end()
    webViews.clear()
}

internal fun BakeViewHost.createViewImpl(viewKind: Int): View {
    viewsCreated++
    return when (viewKind) {
        VIEW_KIND_TEXT -> BakeText(context).also { it.measuredLines = measurer.lines }
        VIEW_KIND_SCROLL -> BakeScroll(context).apply {
            canReport = ::canCallNative
            setScrollDetailHandler { xDp, yDp, heightDp ->
                onDispatchHostEvent(
                    "scroll",
                    linkedMapOf<String, Any?>(
                        "x" to xDp.toDouble(),
                        "y" to yDp.toDouble(),
                        "height" to heightDp.toDouble(),
                    ),
                )
            }
        }
        VIEW_KIND_LIST -> BakeRecyclerList(context).also {
            activeLists.add(it)
            it.passOf = { view -> factoryPasses[view] }
            it.waitsForJs = waitsForJs
        }
        VIEW_KIND_IMAGE -> BakeImageView(context).apply {
            bundleAssetPrefix = this@createViewImpl.bundleAssetPrefix
            bundleDir = this@createViewImpl.bundleDir
            onNaturalSize = { wDp, hDp -> notifyNaturalSize(this, wDp, hDp) }
        }
        VIEW_KIND_INPUT -> BakeTextInput(context)
        VIEW_KIND_TEXTAREA -> BakeTextArea(context)
        VIEW_KIND_SVG -> BakeSvgView(context)
        VIEW_KIND_CONTROL -> BakeControlView(context)
        VIEW_KIND_HEADER -> BakeHeaderView(context).also { headerViewCount++ }
        VIEW_KIND_TABBAR -> BakeTabBarView(context).also(tabBarViews::add)
        VIEW_KIND_MODAL -> BakeModalView(context)
        VIEW_KIND_VIDEO -> BakeVideoView(context).apply {
            bundleAssetPrefix = this@createViewImpl.bundleAssetPrefix
            bundleDir = this@createViewImpl.bundleDir
            onNaturalSize = { wDp, hDp -> notifyNaturalSize(this, wDp, hDp) }
        }
        else -> BakePaintGroup(context)
    }
}

internal fun BakeViewHost.createTextBox(): View {
    viewsCreated++
    return BakeTextBox(context).also { it.label.measuredLines = measurer.lines }
}

internal fun BakeViewHost.notifyNaturalSize(view: View, wDp: Float, hDp: Float) {
    if (!wDp.isFinite() || !hDp.isFinite() || wDp <= 0f || hDp <= 0f) return
    val cb = onSetIntrinsicSize ?: return
    val nodePtr = viewNodePtrs[view] ?: 0L
    mainHandler.post { cb(nodePtr, view, wDp, hDp) }
}

internal fun BakeViewHost.createCustomViewImpl(viewKind: Int, customTypeId: Int): View {
    BakeNativeCustomViewRegistry.create(customTypeId, context)?.let { customView ->
        if (customView is BakeNativeCustomView) {
            customView.setCustomEventEmitter { event, payloadJson ->
                val nodePtr = viewNodePtrs[customView] ?: return@setCustomEventEmitter
                onDispatchEvent(nodePtr, event, 0.0, payloadJson)
            }
            customView.setIntrinsicSizeReporter { wDp, hDp ->
                notifyNaturalSize(customView, wDp, hDp)
            }
        }
        if (customView !is DefinedView<*>) {
            factoryPasses[customView] = NativeViewPass(customView) {
                customView.measureExactly(customView.width, customView.height)
                customView.layout(customView.left, customView.top, customView.right, customView.bottom)
            }
        }
        viewsCreated++
        return customView
    }
    if (customTypeId == CUSTOM_TYPE_CANVAS) {
        viewsCreated++
        return ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_XY
        }
    }
    if (customTypeId == CUSTOM_TYPE_CHART) {
        viewsCreated++
        return BakeChart(context)
    }
    if (customTypeId == BakeCameraView.CUSTOM_TYPE_ID ||
        customTypeId == BakeNativeCustomViewRegistry.typeIdFor("CameraView")
    ) {
        val cam = BakeCameraView(context)
        cam.setCustomEventEmitter { event, payloadJson ->
            val nodePtr = viewNodePtrs[cam] ?: return@setCustomEventEmitter
            onDispatchEvent(nodePtr, event, 0.0, payloadJson)
        }
        viewsCreated++
        return cam
    }
    if (customTypeId == BakeWebView.CUSTOM_TYPE_ID ||
        customTypeId == BakeNativeCustomViewRegistry.typeIdFor("WebView")
    ) {
        val wv = BakeWebView(context).also { webViews.add(it) }
        wv.setCustomEventEmitter { event, payloadJson ->
            val nodePtr = viewNodePtrs[wv] ?: return@setCustomEventEmitter
            onDispatchEvent(nodePtr, event, 0.0, payloadJson)
        }
        viewsCreated++
        return wv
    }
    return when (viewKind) {
        VIEW_KIND_CONTROL, VIEW_KIND_HEADER, VIEW_KIND_TABBAR,
        VIEW_KIND_INPUT, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
        VIEW_KIND_SVG, VIEW_KIND_MODAL, VIEW_KIND_IMAGE,
        VIEW_KIND_SCROLL, VIEW_KIND_LIST, VIEW_KIND_TEXT -> createView(viewKind)
        else -> {
            if (customTypeId >= 100) missingViewTypes.add(customTypeId)
            viewsCreated++
            BakeView(context)
        }
    }
}

internal fun BakeViewHost.insertChildImpl(parent: View, child: View, childIndex: Int) {
    // The core counts the images alone.
    val index = if (parent is BakeTextBox) childIndex + 1 else childIndex
    if (parent is BakeRecyclerList) {
        activeLists.add(parent)
        val isNew = listSlotParents.put(child, parent) !== parent
        // A new view gets its frame before its parent, and no other one while it stays as big. `isLaidOut` is no help:
        // a view that leaves the window forgets that, but keeps its size.
        if (isNew && (child.width > 0 || child.height > 0)) parent.recordSlotFrameDp(child, child.width / density, child.height / density)
        if (deferListSync) {
            parent.registerSlotDeferred(index, child)
            pendingListSyncs.add(parent)
        } else {
            parent.registerSlot(index, child)
        }
        return
    }
    if (BakeHoistedOverlays.isHoisted(child)) {
        BakeHoistedOverlays.move(child, index)
        return
    }
    val vg = parent as? ViewGroup ?: return
    val existingParent = child.parent as? ViewGroup
    if (existingParent === vg && vg is BakeView) {
        vg.move(child, index)
        BakeStickyHelper.refreshEnclosingScrolls(child)
        return
    }
    if (existingParent is BakeView && vg is BakeView) {
        vg.adopt(child, existingParent, index)
    } else if (existingParent != null && existingParent !== vg) {
        existingParent.removeView(child)
    }
    if (child.parent == null) {
        val safeIdx = index.coerceIn(0, vg.childCount)
        vg.addView(child, safeIdx)
    }
    BakeStickyHelper.refreshEnclosingScrolls(child)
    val keepImportant = textRoleContainerMeta.remove(vg)
    if (keepImportant != null && vg.childCount > 0) {
        if (!keepImportant && vg.importantForAccessibility == View.IMPORTANT_FOR_ACCESSIBILITY_YES) {
            vg.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }
        vg.contentDescription = null
    }
}

internal fun BakeViewHost.removeChildImpl(parent: View, child: View) {
    // Both display:none and removal detach the subtree. Capture the editor's
    // window before Android clears focus and drops the token.
    (child.findFocus() as? BakeTextInput)?.let { setFocusImpl(it, false) }
    if (parent is BakeRecyclerList) {
        listSlotParents.remove(child)
        if (deferListSync) {
            parent.unregisterSlotDeferred(child)
            pendingListSyncs.add(parent)
        } else {
            parent.unregisterSlot(child)
        }
        return
    }
    BakeHoistedOverlays.setHoisted(child, false)
    // A hoisted dialog can move back to the page on blur. Outside a batch
    // blur first. During a batch the native callback must wait for Rust.
    if (child.parent !== parent) {
        child.findFocus()?.let { focused -> batchRegistry.afterBatch { clearFocusToPage(focused) } }
    }
    (child.parent as? ViewGroup)?.removeView(child)
}

private fun View.measureExactly(width: Int, height: Int) = measure(
    View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
    View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
)

internal fun BakeViewHost.setFrameImpl(view: View, xDp: Float, yDp: Float, wDp: Float, hDp: Float) {
    val bounds = computeFrameBoundsPx(xDp, yDp, wDp, hDp, density, frameBounds)
    val prevW = view.width
    val prevH = view.height
    if (view is BakeSvgView) {
        view.applySvgFrame(bounds.left, bounds.top, bounds.right, bounds.bottom, wDp * density, hDp * density)
    } else if (view is BakeRecyclerList && deferListSync) {
        activeLists.add(view)
        view.applyFrameDeferred(bounds.left, bounds.top, bounds.right, bounds.bottom)
        pendingListSyncs.add(view)
    } else if (view is BakeFramedView) {
        view.applyFrame(bounds.left, bounds.top, bounds.right, bounds.bottom)
    } else {
        // A ViewGroup of the app lays its children out at the sizes that its measure gave them.
        val pass = factoryPasses[view]
        val ready = view.isAttachedToWindow
        if (pass != null && ready) {
            view.measureExactly(bounds.right - bounds.left, bounds.bottom - bounds.top)
        }
        view.layout(bounds.left, bounds.top, bounds.right, bounds.bottom)
        if (pass != null && !ready) pass.run()
    }
    if (view !is BakeView && view !is BakeText && (view.width != prevW || view.height != prevH)) {
        BakeStickyHelper.reapplyPivot(view)
    }
    val ownerList = listSlotParents[view]
        ?: (view.parent as? BakeRecyclerList)
        ?: (view.parent?.parent as? BakeRecyclerList)
    if (ownerList != null) {
        ownerList.recordSlotFrameDp(view, wDp, hDp)
        if (deferListSync) {
            activeLists.add(ownerList)
            pendingListSyncs.add(ownerList)
        } else {
            ownerList.onSlotMeasured(view, wDp, hDp)
        }
    }
}

internal fun BakeViewHost.setVisualImpl(
    view: View,
    bgArgb: Int,
    rTL: Float,
    rTR: Float,
    rBR: Float,
    rBL: Float,
    borderWidthDp: Float,
    borderArgb: Int,
    opacity: Float,
    overflowClip: Int,
    elevationDp: Float,
    zIndex: Int,
    borderStyle: Int,
) {
    BakePointerPassThrough.set(view, (borderStyle and BORDER_STYLE_PASSES_POINTER_FLAG) != 0)
    if (view is BakeFramedView) {
        view.applyVisual(
            bgArgb = bgArgb,
            rTL = rTL * density,
            rTR = rTR * density,
            rBR = rBR * density,
            rBL = rBL * density,
            borderWidthPx = borderWidthDp * density,
            borderArgb = borderArgb,
            opacity = opacity,
            overflowClip = overflowClip != 0,
            elevationPx = elevationDp * density,
            zIndex = zIndex,
            borderStyle = borderStyle and BORDER_STYLE_MASK,
        )
    } else {
        view.alpha = opacity
        view.translationZ = zIndex.toFloat()
    }
}

internal fun BakeViewHost.applyBorderWidthsImpl(
    view: View,
    topDp: Float,
    rightDp: Float,
    bottomDp: Float,
    leftDp: Float,
) {
    val t = topDp * density
    val r = rightDp * density
    val b = bottomDp * density
    val l = leftDp * density
    when (view) {
        is BakeView -> view.applyBorderWidths(t, r, b, l)
        is BakeText -> view.applyBorderWidths(t, r, b, l)
        is BakeImageView -> view.applyBorderWidths(t, r, b, l)
        is BakeTextInput -> view.applyBorderWidths(t, r, b, l)
        is BakeChart -> view.applyBorderWidths(t, r, b, l)
        is BakeSvgView -> view.applyBorderWidths(t, r, b, l)
        is BakeControlView -> view.applyBorderWidths(t, r, b, l)
        is BakeVideoView -> view.applyBorderWidths(t, r, b, l)
        is BakeRecyclerList -> view.applyBorderWidths(t, r, b, l)
    }
}

internal fun BakeViewHost.applyGradientImpl(
    view: View,
    angleDeg: Float,
    stopCount: Int,
    c0: Int,
    c1: Int,
    c2: Int,
    c3: Int,
    s0: Float,
    s1: Float,
    s2: Float,
    s3: Float,
) {
    if (view is BakeView) {
        view.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
    } else if (view is BakeText) {
        view.applyGradient(angleDeg, stopCount, c0, c1, c2, c3, s0, s1, s2, s3)
    }
}

internal fun BakeViewHost.applyShadowImpl(
    view: View,
    colorArgb: Int,
    offsetXDp: Float,
    offsetYDp: Float,
    radiusDp: Float,
    opacity: Float,
) {
    val ox = offsetXDp * density
    val oy = offsetYDp * density
    val r = radiusDp * density
    if (view is BakeView) {
        view.applyShadow(colorArgb, ox, oy, r, opacity)
    } else if (view is BakeText) {
        view.applyShadow(colorArgb, ox, oy, r, opacity)
    }
}

internal fun BakeViewHost.applyStickyImpl(
    view: View,
    edgeMask: Int,
    insetTop: Float,
    insetRight: Float,
    insetBottom: Float,
    insetLeft: Float,
    flowX: Float,
    flowY: Float,
    flowW: Float,
    flowH: Float,
    limitX: Float,
    limitY: Float,
    limitW: Float,
    limitH: Float,
) {
    if (edgeMask == 0) {
        BakeStickyHelper.setSticky(view, null)
    } else {
        BakeStickyHelper.setSticky(
            view,
            BakeStickyConstraint(
                edgeMask = edgeMask,
                insetTop = insetTop,
                insetRight = insetRight,
                insetBottom = insetBottom,
                insetLeft = insetLeft,
                flowX = flowX,
                flowY = flowY,
                flowW = flowW,
                flowH = flowH,
                limitX = limitX,
                limitY = limitY,
                limitW = limitW,
                limitH = limitH,
            ),
        )
    }
}

internal fun BakeViewHost.setTransformMatrix(
    view: View,
    a: Float,
    b: Float,
    c: Float,
    d: Float,
    txDp: Float,
    tyDp: Float,
    originX: Float,
    originY: Float,
) {
    BakeStickyHelper.applyBaseTransformMatrix(
        view = view,
        a = a,
        b = b,
        c = c,
        d = d,
        txPx = txDp * density,
        tyPx = tyDp * density,
        originXPct = originX,
        originYPct = originY,
    )
}
