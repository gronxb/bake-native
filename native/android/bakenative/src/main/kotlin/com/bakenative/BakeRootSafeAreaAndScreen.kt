package com.bakenative

import android.content.Context
import android.os.Build
import android.util.DisplayMetrics
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import kotlin.math.abs
import kotlin.math.max

internal fun extractSafeAreaInsetsPx(insets: WindowInsets?): IntArray {
    if (insets == null) return intArrayOf(0, 0, 0, 0)
    if (Build.VERSION.SDK_INT >= 30) {
        val ins = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        return intArrayOf(ins.top, ins.right, ins.bottom, ins.left)
    }
    @Suppress("DEPRECATION")
    val cutout = insets.displayCutout
    @Suppress("DEPRECATION")
    val top = max(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0)
    @Suppress("DEPRECATION")
    val right = max(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0)
    @Suppress("DEPRECATION")
    val bottom = max(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
    @Suppress("DEPRECATION")
    val left = max(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0)
    return intArrayOf(top, right, bottom, left)
}

internal fun BakeNativeRootView.syncAutoSafeAreaInsets() {
    val auto = computeAutoSafeAreaDp(
        fitsContent, hasExplicitSafeAreaInsets, ignoresSafeArea,
        windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx, density,
    ) ?: return
    applyEffectiveNativeInsets(auto[0], auto[1], auto[2], auto[3])
}

internal fun BakeNativeRootView.applyEffectiveNativeInsets(
    topDp: Float,
    rightDp: Float,
    bottomDp: Float,
    leftDp: Float,
) {
    if (topDp == insetTopDp && rightDp == insetRightDp && bottomDp == insetBottomDp && leftDp == insetLeftDp) {
        return
    }
    insetTopDp = topDp
    insetRightDp = rightDp
    insetBottomDp = bottomDp
    insetLeftDp = leftDp
    if (width > 0 && height > 0 && (pinnedHeader != null || pinnedTabBar != null || screenStack != null)) {
        screenStack?.syncPageHeaders()
        layoutRootChildren(width, height)
    }
    val h = nativeHandle
    if (h == 0L) return
    jniSetInsets(h, topDp, rightDp, bottomDp, leftDp)
    if (viewportWDp > 0f && viewportHDp > 0f) {
        jniCommit(h, viewportWDp, viewportHDp, density)
        onAfterNativeMutation()
    }
}

internal fun BakeNativeRootView.setSafeAreaInsetsImpl(
    topDp: Float,
    rightDp: Float,
    bottomDp: Float,
    leftDp: Float,
) {
    val wasExplicit = hasExplicitSafeAreaInsets
    val changed = topDp != insetTopDp || rightDp != insetRightDp || bottomDp != insetBottomDp || leftDp != insetLeftDp
    hasExplicitSafeAreaInsets = true
    applyEffectiveNativeInsets(topDp, rightDp, bottomDp, leftDp)
    if (!wasExplicit || changed) {
        screenStack?.syncPageHeaders()
        requestLayout()
        if (width > 0 && height > 0) {
            layoutRootChildren(width, height)
            syncViewportForSize(width, height)
        }
    }
}

internal fun BakeNativeRootView.recomputeClippedWindowSafeArea(forceAutoSync: Boolean = false): Boolean {
    val clipped = clippedSafeAreaScratch
    if (width > 0 && height > 0 && rootView.width > 0 && rootView.height > 0) {
        val pos = windowLocationScratch
        getLocationInWindow(pos)
        clipSafeAreaInsetsPx(
            rawWindowSafeTopPx, rawWindowSafeRightPx, rawWindowSafeBottomPx, rawWindowSafeLeftPx,
            pos[0], pos[1], width, height, rootView.width, rootView.height, clipped,
        )
    } else {
        clipped[0] = rawWindowSafeTopPx
        clipped[1] = rawWindowSafeRightPx
        clipped[2] = rawWindowSafeBottomPx
        clipped[3] = rawWindowSafeLeftPx
    }
    val safeChanged = clipped[0] != windowSafeTopPx ||
        clipped[1] != windowSafeRightPx ||
        clipped[2] != windowSafeBottomPx ||
        clipped[3] != windowSafeLeftPx
    if (safeChanged) {
        windowSafeTopPx = clipped[0]
        windowSafeRightPx = clipped[1]
        windowSafeBottomPx = clipped[2]
        windowSafeLeftPx = clipped[3]
    }
    if ((safeChanged || forceAutoSync) && !fitsContent) syncAutoSafeAreaInsets()
    return safeChanged
}

internal fun BakeNativeRootView.updateWindowSafeArea(insets: WindowInsets): Boolean {
    val rawPx = extractSafeAreaInsetsPx(insets)
    rawWindowSafeTopPx = rawPx[0]
    rawWindowSafeRightPx = rawPx[1]
    rawWindowSafeBottomPx = rawPx[2]
    rawWindowSafeLeftPx = rawPx[3]
    hasWindowInsets = true
    return recomputeClippedWindowSafeArea(forceAutoSync = true)
}

internal fun BakeNativeRootView.onApplyWindowInsetsImpl(insets: WindowInsets) {
    applyImeWindowInsets(insets, rootImePx = windowImeBottomPx())
    val safeChanged = updateWindowSafeArea(insets)
    if (safeChanged && !fitsContent) {
        var notified = false
        if (!ignoresSafeArea && !hasExplicitSafeAreaInsets) {
            screenStack?.syncPageHeaders()
            requestLayout()
            if (width > 0 && height > 0) {
                layoutRootChildren(width, height)
                val prevW = viewportWDp
                val prevH = viewportHDp
                syncViewportForSize(width, height)
                notified = prevW != viewportWDp || prevH != viewportHDp
            }
        }
        if (!notified) {
            notifyJsViewportChange()
        }
        sendEvent("safeArea", null)
    }
}

internal fun BakeNativeRootView.onAncestorScrollChanged() {
    if (!hasWindowInsets || fitsContent || width <= 0 || height <= 0) return
    val safeChanged = recomputeClippedWindowSafeArea()
    if (!safeChanged) return
    var notified = false
    if (!ignoresSafeArea && !hasExplicitSafeAreaInsets) {
        screenStack?.syncPageHeaders()
        layoutRootChildren(width, height)
        val prevW = viewportWDp
        val prevH = viewportHDp
        syncViewportForSize(width, height)
        notified = prevW != viewportWDp || prevH != viewportHDp
    }
    if (!notified) {
        notifyJsViewportChange()
    }
    sendEvent("safeArea", null)
}

internal fun BakeNativeRootView.readRealScreenMetricsDp(): Pair<Double, Double>? {
    val fallbackDm = context.resources.displayMetrics
    var realW = 0
    var realH = 0
    val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    if (wm != null) {
        if (Build.VERSION.SDK_INT >= 30) {
            val bounds = wm.maximumWindowMetrics.bounds
            realW = bounds.width()
            realH = bounds.height()
        } else {
            @Suppress("DEPRECATION")
            val display = wm.defaultDisplay
            if (display != null) {
                val realDm = DisplayMetrics()
                @Suppress("DEPRECATION")
                display.getRealMetrics(realDm)
                realW = realDm.widthPixels
                realH = realDm.heightPixels
            }
        }
    }
    return computeScreenSizeDp(realW, realH, fallbackDm.widthPixels, fallbackDm.heightPixels, density)
}

internal fun BakeNativeRootView.syncScreenMetricsToJs(
    force: Boolean = false,
    notifyIfChanged: Boolean = false,
) {
    val h = nativeHandle
    if (h == 0L) return
    val (wDp, hDp) = readRealScreenMetricsDp() ?: return
    val scale = density.toDouble()
    val changed = abs(wDp - lastScreenWidthDp) > 0.01 ||
        abs(hDp - lastScreenHeightDp) > 0.01 ||
        abs(scale - lastScreenScale) > 0.001
    if (!force && !changed) return
    lastScreenWidthDp = wDp
    lastScreenHeightDp = hDp
    lastScreenScale = scale
    val payload = HashMap<String, Any>(3)
    payload["width"] = wDp
    payload["height"] = hDp
    payload["scale"] = scale
    jniSetGlobal(h, "__bnScreenMetrics", payload)
    if (notifyIfChanged && changed && hermesStarted) {
        notifyJsViewportChange()
    }
}

internal fun BakeNativeRootView.effectiveSafeInsetsPx(): IntArray {
    val hdr = pinnedHeader
    val headerVisible = (hdr != null && hdr.parent === this && hdr.visibility == View.VISIBLE) || hasActiveInlineHeader()
    val bar = pinnedTabBar
    val tabVisible = bar != null && bar.visibility == View.VISIBLE &&
        (bar.parent === this || (tabBarHostView != null && bar.parent === tabBarHostView))
    return computeEffectiveSafeInsetsPx(
        fitsContent, ignoresSafeArea, headerVisible, tabVisible,
        windowSafeTopPx, windowSafeRightPx, windowSafeBottomPx, windowSafeLeftPx,
        hasExplicitSafeAreaInsets = hasExplicitSafeAreaInsets,
    )
}
