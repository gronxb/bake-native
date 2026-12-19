package com.bakenative

import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import java.lang.ref.WeakReference
import java.nio.ByteBuffer

internal fun BakeViewHost.registerViewImpl(view: View): Int {
    return if (freeViewIds.isNotEmpty()) {
        val recycled = freeViewIds.removeAt(freeViewIds.size - 1)
        viewsById[recycled] = view
        recycled
    } else {
        val next = viewsById.size
        viewsById.add(view)
        next
    }
}

internal fun BakeViewHost.unregisterViewImpl(id: Int) {
    if (id >= 0 && id < viewsById.size) {
        val view = viewsById[id]
        if (view != null) {
            if (view is BakeScroll) view.scrollLimit = null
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
            viewNodePtrs.remove(view)?.let { ptr ->
                handlerBindings.remove(ptr)
                nodeViews.remove(ptr and BakeViewHost.NODE_KEY_MASK)
            }
        }
        viewsById[id] = null
        freeViewIds.add(id)
    }
}

internal fun BakeViewHost.applyTranslationsImpl(ids: IntArray, xy: FloatArray, count: Int) {
    val d = density
    val list = viewsById
    val size = list.size
    var i = 0
    var j = 0
    while (i < count) {
        val id = ids[i]
        if (id in 0 until size) {
            val v = list[id]
            if (v != null) {
                v.translationX = xy[j] * d
                v.translationY = xy[j + 1] * d
            }
        }
        i++
        j += 2
    }
}

internal fun BakeViewHost.createViewImpl(viewKind: Int): View {
    viewsCreated++
    return when (viewKind) {
        VIEW_KIND_TEXT -> BakeText(context)
        VIEW_KIND_SCROLL -> BakeScroll(context).apply {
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
        VIEW_KIND_LIST -> BakeRecyclerList(context).also { activeLists.add(it) }
        VIEW_KIND_IMAGE -> BakeImageView(context).apply {
            bundleAssetPrefix = this@createViewImpl.bundleAssetPrefix
            bundleDir = this@createViewImpl.bundleDir
            onNaturalSize = { wDp, hDp -> notifyNaturalSize(this, wDp, hDp) }
        }
        VIEW_KIND_INPUT -> BakeTextInput(context)
        VIEW_KIND_TEXTAREA -> BakeTextArea(context)
        VIEW_KIND_SVG -> BakeSvgView(context)
        VIEW_KIND_CONTROL -> BakeControlView(context)
        VIEW_KIND_HEADER -> {
            headerViewCount++
            BakeHeaderView(context)
        }
        VIEW_KIND_TABBAR -> {
            tabBarViewCount++
            BakeTabBarView(context)
        }
        VIEW_KIND_MODAL -> BakeModalView(context)
        VIEW_KIND_VIDEO -> BakeVideoView(context).apply {
            bundleAssetPrefix = this@createViewImpl.bundleAssetPrefix
            bundleDir = this@createViewImpl.bundleDir
            onNaturalSize = { wDp, hDp -> notifyNaturalSize(this, wDp, hDp) }
        }
        else -> BakeView(context)
    }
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
        val wv = BakeWebView(context)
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
            viewsCreated++
            BakeView(context)
        }
    }
}

internal fun BakeViewHost.insertChildImpl(parent: View, child: View, index: Int) {
    if (parent is BakeRecyclerList) {
        activeLists.add(parent)
        listSlotParents[child] = parent
        if (deferListSync) {
            parent.registerSlotDeferred(index, child)
            pendingListSyncs.add(parent)
        } else {
            parent.registerSlot(index, child)
        }
        return
    }
    val vg = parent as? ViewGroup ?: return
    val existingParent = child.parent as? ViewGroup
    if (existingParent != null && existingParent !== vg) {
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
    decrementChromeCounts(child)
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
    // Blur can synchronously move a hoisted dialog back to the page. Let that
    // finish before removeView starts mutating the window's child array.
    if (child.parent !== parent) child.findFocus()?.clearFocus()
    (child.parent as? ViewGroup)?.removeView(child)
}

private fun BakeViewHost.decrementChromeCounts(view: View) {
    if (headerViewCount == 0 && tabBarViewCount == 0) return
    when (view) {
        is BakeHeaderView -> if (headerViewCount > 0) headerViewCount--
        is BakeTabBarView -> if (tabBarViewCount > 0) tabBarViewCount--
        is ViewGroup -> {
            for (i in 0 until view.childCount) {
                decrementChromeCounts(view.getChildAt(i))
            }
        }
    }
}

internal fun BakeViewHost.setFrameImpl(view: View, xDp: Float, yDp: Float, wDp: Float, hDp: Float) {
    val bounds = computeFrameBoundsPx(xDp, yDp, wDp, hDp, density)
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
        view.layout(bounds.left, bounds.top, bounds.right, bounds.bottom)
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
    val level = computeVisualZLevel(borderStyle, zIndex, BakeStickyHelper.stickyMinZPx(view))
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
            zIndex = level,
            borderStyle = borderStyle and BORDER_STYLE_MASK,
        )
    } else {
        view.alpha = opacity
        val tz = computeFallbackTranslationZ(
            level = level,
            hasActiveSticky = BakeStickyHelper.hasActiveSticky(view),
            stickyMinZPx = BakeStickyHelper.stickyMinZPx(view),
        )
        if (view.translationZ != tz) view.translationZ = tz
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

internal fun BakeViewHost.setTextImpl(
    view: View,
    utf8: String,
    argb: Int,
    fontSizeDp: Float,
    weight: Int,
    maxLines: Int,
    textAlign: Int,
    italic: Boolean,
    textDecoration: Int,
    textOverflow: Int,
    direction: Int,
    lineHeightDp: Float,
    letterSpacingDp: Float,
    insetTopDp: Float,
    insetRightDp: Float,
    insetBottomDp: Float,
    insetLeftDp: Float,
) {
    // A text field (`<input>` / `<textarea>`): apply CSS text style and content-box insets.
    if (view is BakeTextInput) {
        view.applyTextStyle(
            argb = argb,
            fontSizePx = fontSizeDp * density,
            weight = weight,
            italic = italic,
            textAlign = textAlign,
            insetTopPx = insetTopDp * density,
            insetRightPx = insetRightDp * density,
            insetBottomPx = insetBottomDp * density,
            insetLeftPx = insetLeftDp * density,
        )
        return
    }
    // A spinner: its color (RN ActivityIndicator `color`); it has no text.
    if (view is BakeControlView && view.authorLabel == null) {
        view.applySpinnerColor(argb)
        return
    }
    // A select whose box is the author's: its selected option's label, drawn as text.
    ((view as? BakeControlView)?.authorLabel ?: view as? BakeText)?.let { tv ->
        tv.bundleAssetPrefix = bundleAssetPrefix
        tv.bundleDir = bundleDir
        tv.applyText(
            str = utf8,
            argb = argb,
            fontSizePx = fontSizeDp * density,
            weight = weight,
            maxLines = maxLines,
            textAlign = textAlign,
            italic = italic,
            textDecoration = textDecoration,
            textOverflow = textOverflow,
            direction = direction,
            lineHeightPx = lineHeightDp * density,
            letterSpacingPx = letterSpacingDp * density,
            insetTopPx = insetTopDp * density,
            insetRightPx = insetRightDp * density,
            insetBottomPx = insetBottomDp * density,
            insetLeftPx = insetLeftDp * density,
        )
    }
}

internal fun BakeViewHost.setImageImpl(
    view: View,
    src: String,
    objectFit: Int,
    posXPct: Float,
    posXPx: Float,
    posYPct: Float,
    posYPx: Float,
    insetTopDp: Float,
    insetRightDp: Float,
    insetBottomDp: Float,
    insetLeftDp: Float,
) {
    if (view is BakeImageView) {
        view.bundleAssetPrefix = bundleAssetPrefix
        view.bundleDir = bundleDir
        view.applySource(
            src = src,
            objectFit = objectFit,
            posXPct = posXPct,
            posXPx = posXPx,
            posYPct = posYPct,
            posYPx = posYPx,
            insetTopPx = insetTopDp * density,
            insetRightPx = insetRightDp * density,
            insetBottomPx = insetBottomDp * density,
            insetLeftPx = insetLeftDp * density,
        )
    }
}

internal fun presentCanvasImpl(view: View, width: Int, height: Int, rgba: ByteBuffer) {
    val target = view as? ImageView ?: return
    val previous = (target.drawable as? BitmapDrawable)?.bitmap
    val bitmap = previous?.takeIf { it.width == width && it.height == height }
        ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    bitmap.copyPixelsFromBuffer(rgba)
    if (previous === bitmap) target.invalidate() else target.setImageBitmap(bitmap)
}

internal fun applyEffectsBitmapImpl(
    view: View,
    outsetLeftPx: Float,
    outsetTopPx: Float,
    outsetRightPx: Float,
    outsetBottomPx: Float,
    widthPx: Int,
    heightPx: Int,
    rgba: ByteBuffer,
    suppressChildren: Boolean,
) {
    when (view) {
        is BakeView -> view.applyEffectsBitmap(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba, suppressChildren,
        )
        is BakeText -> view.applyEffectsBitmap(
            outsetLeftPx, outsetTopPx, outsetRightPx, outsetBottomPx,
            widthPx, heightPx, rgba,
        )
    }
}

internal fun clearEffectsBitmapImpl(view: View) {
    when (view) {
        is BakeView -> view.clearEffectsBitmap()
        is BakeText -> view.clearEffectsBitmap()
    }
}

internal fun BakeViewHost.applyMaskImpl(
    view: View,
    url: String,
    sizeMode: Int,
    repeatMode: Int,
    widthAuto: Boolean,
    heightAuto: Boolean,
    widthPct: Float,
    widthPx: Float,
    heightPct: Float,
    heightPx: Float,
    posXPct: Float,
    posXPx: Float,
    posYPct: Float,
    posYPx: Float,
    maskMode: Int,
    gradWidth: Int,
    gradHeight: Int,
    gradRgba: ByteBuffer?,
) {
    require(url.isEmpty()) { "Only in-memory bitmaps are accepted" }
    if (gradRgba == null || gradWidth <= 0 || gradHeight <= 0 ||
        gradWidth.toLong() * gradHeight > gradRgba.remaining() / 4
    ) return clearMaskImpl(view)
    val bytes = ByteArray(gradWidth * gradHeight * 4)
    gradRgba.duplicate().get(bytes)
    val pixels = straightRgbaToMaskArgb(bytes, gradWidth * gradHeight, maskMode != 0)
    val bitmap = android.graphics.Bitmap.createBitmap(pixels, gradWidth, gradHeight, android.graphics.Bitmap.Config.ARGB_8888)
    val drawer = BakeMaskDrawer()
    drawer.applyBitmap(bitmap, gradWidth / density, gradHeight / density, sizeMode, repeatMode,
        posXPct, posYPct, widthAuto, heightAuto, widthPct, widthPx, heightPct, heightPx, posXPx, posYPx)
    when (view) {
        is BakeView -> {
            view.maskDrawer = drawer
            view.setWillNotDraw(false)
        }
        is BakeText -> view.maskDrawer = drawer
    }
    view.invalidate()
}

internal fun clearMaskImpl(view: View) {
    when (view) {
        is BakeView -> view.clearMask()
        is BakeText -> view.clearMask()
    }
}

internal fun BakeViewHost.setCustomPayloadImpl(view: View, customTypeId: Int, payload: String) {
    when (view) {
        is BakeSvgView -> view.applySvgWithColor(payload, customTypeId, customTypeId != 0)
        is BakeHeaderView -> {
            view.applyHeaderPayload(payload)
            onHeaderUpdated?.invoke(view)
        }
        is BakeTabBarView -> view.applyTabBarPayload(payload)
        is BakeControlView -> view.applySelectPayload(payload, customTypeId == CUSTOM_TYPE_AUTHOR_CONTROL)
        is BakeVideoView -> {
            view.bundleAssetPrefix = bundleAssetPrefix
            view.bundleDir = bundleDir
            view.applyVideoPayload(payload)
        }
        is BakeTextInput -> view.applyPayload(payload)
        is BakeNativeCustomView -> view.applyCustomPayload(payload)
    }
}

internal fun setControlImpl(
    view: View,
    controlKind: Int,
    value: String,
    checked: Boolean,
    disabled: Boolean,
    numericValue: Double,
) {
    when (view) {
        is BakeTextInput -> view.applyControlValue(value, disabled)
        is BakeControlView -> view.applyControl(controlKind, value, checked, disabled, numericValue)
        is BakeSwitchView -> view.applySwitch(checked, disabled)
    }
}

internal fun BakeViewHost.setBackgroundImageImpl(
    view: View,
    url: String,
    sizeMode: Int,
    repeatMode: Int,
    widthAuto: Boolean,
    heightAuto: Boolean,
    widthPct: Float,
    widthPx: Float,
    heightPct: Float,
    heightPx: Float,
    posXPct: Float,
    posXPx: Float,
    posYPct: Float,
    posYPx: Float,
) {
    when (view) {
        is BakeView -> view.applyBackgroundImage(
            url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        )
        is BakeText -> view.applyBackgroundImage(
            url, sizeMode, repeatMode, widthAuto, heightAuto,
            widthPct, widthPx, heightPct, heightPx, posXPct, posXPx, posYPct, posYPx,
            bundleAssetPrefix, bundleDir,
        )
    }
}

internal fun BakeViewHost.invokeViewCommandJsiImpl(
    view: View?,
    nodeKey: Long,
    viewName: String,
    cmdName: String,
    argsObj: Any?,
): Array<Any?> {
    val masked = nodeKey and BakeViewHost.NODE_KEY_MASK
    if (view != null && masked != 0L) {
        nodeViews[masked] = WeakReference(view)
    }
    val argsList = (argsObj as? List<*>) ?: emptyList<Any?>()
    return invokeViewCommandTyped(masked, viewName, cmdName, argsList)
}

internal fun BakeViewHost.invokeViewCommandTyped(
    nodeKey: Long,
    viewName: String,
    cmdName: String,
    args: List<Any?>,
): Array<Any?> {
    val view = nodeViews[nodeKey and BakeViewHost.NODE_KEY_MASK]?.get() ?: return arrayOf(1, null)
    return try {
        when (view) {
            is BakeVideoView -> when (cmdName) {
                "play" -> {
                    view.play()
                    arrayOf(1, null)
                }
                "pause" -> {
                    view.pause()
                    arrayOf(1, null)
                }
                "seek" -> {
                    val secs = (args.firstOrNull() as? Number)?.toDouble() ?: Double.NaN
                    if (secs.isFinite()) view.seek(secs)
                    arrayOf(1, null)
                }
                "setMuted" -> {
                    view.setMuted(args.firstOrNull() == true)
                    arrayOf(1, null)
                }
                "setVolume" -> {
                    val vol = (args.firstOrNull() as? Number)?.toDouble() ?: 1.0
                    if (vol.isFinite()) view.setVolume(vol.toFloat())
                    arrayOf(1, null)
                }
                "setLoop" -> {
                    view.setLoop(args.firstOrNull() == true)
                    arrayOf(1, null)
                }
                else -> arrayOf(-1, "unknown Video command: $cmdName")
            }
            is BakeModalView -> when (cmdName) {
                "showModal" -> {
                    view.visibility = View.VISIBLE
                    arrayOf(1, null)
                }
                "hideOverlay" -> {
                    view.visibility = View.GONE
                    arrayOf(1, null)
                }
                else -> arrayOf(-1, "unknown Modal command: $cmdName")
            }
            else -> arrayOf(-1, "unknown view command: $viewName.$cmdName")
        }
    } catch (t: Throwable) {
        arrayOf(-1, t.message ?: t.javaClass.simpleName)
    }
}
