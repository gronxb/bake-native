package com.bakenative

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

internal const val MEASURE_MODE_UNSPECIFIED: Int = 0
internal const val MEASURE_MODE_EXACTLY: Int = 1
internal const val MEASURE_MODE_AT_MOST: Int = 2

internal fun computeEffectiveSafeInsetsPx(
    fitsContent: Boolean,
    ignoresSafeArea: Boolean,
    headerVisible: Boolean,
    tabVisible: Boolean,
    windowSafeTopPx: Int,
    windowSafeRightPx: Int,
    windowSafeBottomPx: Int,
    windowSafeLeftPx: Int,
): IntArray {
    if (fitsContent || ignoresSafeArea) return intArrayOf(0, 0, 0, 0)
    val top = if (headerVisible) 0 else windowSafeTopPx
    val bottom = if (tabVisible) 0 else windowSafeBottomPx
    return intArrayOf(top, windowSafeRightPx, bottom, windowSafeLeftPx)
}

internal fun computeViewportSizePx(
    widthPx: Int,
    heightPx: Int,
    effectiveInsetsPx: IntArray,
): Pair<Int, Int> {
    val w = (widthPx - effectiveInsetsPx[3] - effectiveInsetsPx[1]).coerceAtLeast(0)
    val h = (heightPx - effectiveInsetsPx[0] - effectiveInsetsPx[2]).coerceAtLeast(0)
    return w to h
}

/**
 * Computes the logical page viewport size (px) inside the root view after excluding safe-area
 * insets, an opaque pinned/inline navigation header, and a pinned bottom tab bar. A transparent
 * header overlays the page and contributes 0 top inset.
 */
internal fun computePageViewportSizePx(
    layout: RootChildrenLayoutResult,
    inlineHeaderInsetTopPx: Int = 0,
): Pair<Int, Int> {
    val effTopPx = max(layout.scrollTopPx, inlineHeaderInsetTopPx.coerceAtLeast(0))
    val w = (layout.scrollRightPx - layout.scrollLeftPx).coerceAtLeast(0)
    val h = (layout.scrollBottomPx - effTopPx).coerceAtLeast(0)
    return w to h
}

internal fun computeAutoSafeAreaDp(
    fitsContent: Boolean,
    hasExplicitSafeAreaInsets: Boolean,
    ignoresSafeArea: Boolean,
    windowSafeTopPx: Int,
    windowSafeRightPx: Int,
    windowSafeBottomPx: Int,
    windowSafeLeftPx: Int,
    density: Float,
): FloatArray? {
    if (fitsContent || hasExplicitSafeAreaInsets) return null
    return if (ignoresSafeArea) {
        floatArrayOf(
            windowSafeTopPx.toFloat() / density,
            windowSafeRightPx.toFloat() / density,
            windowSafeBottomPx.toFloat() / density,
            windowSafeLeftPx.toFloat() / density,
        )
    } else {
        floatArrayOf(0f, 0f, 0f, 0f)
    }
}

internal fun computeContainerInsetBounds(
    posX: Int,
    posY: Int,
    viewWidth: Int,
    viewHeight: Int,
    rootWidth: Int,
    rootHeight: Int,
): IntArray = intArrayOf(
    max(0, posX),
    max(0, posY),
    max(0, rootWidth - posX - viewWidth),
    max(0, rootHeight - posY - viewHeight),
)

/**
 * The part of [safePx] (top, right, bottom, left) that reaches past [bounds] (left, top, right, bottom),
 * the space between the window's edges and the root. The same as `WindowInsets.inset` from Android 10.
 */
internal fun insetSafeAreaPx(safePx: IntArray, bounds: IntArray): IntArray = intArrayOf(
    max(0, safePx[0] - bounds[1]),
    max(0, safePx[1] - bounds[2]),
    max(0, safePx[2] - bounds[3]),
    max(0, safePx[3] - bounds[0]),
)

internal fun computeFitsContentMeasuredHeightPx(
    fitsContent: Boolean,
    measuredContentHeightDp: Float,
    density: Float,
    heightMode: Int,
    heightSizePx: Int,
): Int {
    if (!fitsContent || measuredContentHeightDp <= 0f) return heightSizePx
    val desiredPx = (measuredContentHeightDp * density).roundToInt().coerceAtLeast(1)
    return when (heightMode) {
        MEASURE_MODE_EXACTLY -> heightSizePx
        MEASURE_MODE_AT_MOST -> desiredPx.coerceAtMost(heightSizePx)
        else -> desiredPx
    }
}

internal fun computeViewportDp(
    effWidthPx: Int,
    effHeightPx: Int,
    density: Float,
    fitsContent: Boolean,
    measuredContentHeightDp: Float,
): Pair<Float, Float> {
    val wDp = effWidthPx.toFloat() / density
    val effHDp = effHeightPx.toFloat() / density
    val hDp = if (fitsContent && measuredContentHeightDp > 0f) {
        measuredContentHeightDp.coerceAtLeast(effHDp)
    } else {
        effHDp
    }
    return wDp to hDp
}

internal fun isContentHeightSignificantlyChanged(
    contentHeightDp: Float,
    previousMeasuredHeightDp: Float,
): Boolean = contentHeightDp > 0f && abs(contentHeightDp - previousMeasuredHeightDp) >= 0.5f

internal data class RootChildrenLayoutInput(
    val widthPx: Int,
    val heightPx: Int,
    val density: Float,
    val fitsContent: Boolean,
    val ignoresSafeArea: Boolean,
    val windowSafeTopPx: Int,
    val windowSafeRightPx: Int,
    val windowSafeBottomPx: Int,
    val windowSafeLeftPx: Int,
    val insetTopDp: Float,
    val insetBottomDp: Float,
    val headerVisible: Boolean,
    val headerDesiredHeightPx: Int,
    val headerTransparent: Boolean,
    val inlineHeaderVisible: Boolean,
    val tabVisible: Boolean,
    val hostedTabVisible: Boolean,
    val tabDesiredHeightPx: Int,
)

internal data class RootChildrenLayoutResult(
    val effLeftPx: Int,
    val effRightPx: Int,
    val headerTopPadPx: Int,
    val headerTotalHeightPx: Int,
    val scrollLeftPx: Int,
    val scrollTopPx: Int,
    val scrollRightPx: Int,
    val scrollBottomPx: Int,
    val tabBottomPadPx: Int,
    val tabHeightPx: Int,
)

internal fun computeRootChildrenLayout(input: RootChildrenLayoutInput): RootChildrenLayoutResult {
    val w = input.widthPx
    val h = input.heightPx
    val protectSafeArea = !input.fitsContent && !input.ignoresSafeArea
    val effLeftPx = if (protectSafeArea) input.windowSafeLeftPx else 0
    val effRightPx = if (protectSafeArea) input.windowSafeRightPx else 0

    val topInsetPx = (input.insetTopDp * input.density).roundToInt().coerceAtLeast(0)
    val effTopPx = if (protectSafeArea && !input.headerVisible && !input.inlineHeaderVisible) input.windowSafeTopPx else 0
    val headerTopPadPx = if (protectSafeArea) max(topInsetPx, input.windowSafeTopPx) else topInsetPx
    val headerTotalH = if (input.headerVisible) {
        val baseH = if (input.headerDesiredHeightPx > 0) input.headerDesiredHeightPx else (56f * input.density).roundToInt()
        (baseH + headerTopPadPx).coerceAtMost(h)
    } else {
        0
    }
    val scrollTop = if (!input.ignoresSafeArea && input.headerVisible && !input.headerTransparent) headerTotalH else effTopPx

    val bottomInsetPx = (input.insetBottomDp * input.density).roundToInt().coerceAtLeast(0)
    val effBottomPx = if (protectSafeArea && !input.tabVisible && !input.hostedTabVisible) input.windowSafeBottomPx else 0
    val tabBottomPadPx = if (protectSafeArea) max(bottomInsetPx, input.windowSafeBottomPx) else bottomInsetPx
    val tabH = if (input.tabVisible) {
        val baseH = if (input.tabDesiredHeightPx > 0) input.tabDesiredHeightPx else (80f * input.density).roundToInt()
        (baseH + tabBottomPadPx).coerceAtMost(h - scrollTop)
    } else {
        0
    }
    val scrollRight = (w - effRightPx).coerceAtLeast(effLeftPx)
    val scrollBottom = if (!input.ignoresSafeArea && input.tabVisible) {
        (h - tabH).coerceAtLeast(scrollTop)
    } else {
        (h - effBottomPx).coerceAtLeast(scrollTop)
    }
    return RootChildrenLayoutResult(
        effLeftPx = effLeftPx,
        effRightPx = effRightPx,
        headerTopPadPx = headerTopPadPx,
        headerTotalHeightPx = headerTotalH,
        scrollLeftPx = effLeftPx,
        scrollTopPx = scrollTop,
        scrollRightPx = scrollRight,
        scrollBottomPx = scrollBottom,
        tabBottomPadPx = tabBottomPadPx,
        tabHeightPx = tabH,
    )
}

internal data class HostedTabBarFrame(
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int,
    val bottomPadPx: Int,
    val effLeftPx: Int,
    val effRightPx: Int,
)

internal fun computeHostedTabBarFrame(
    rootW: Int,
    rootH: Int,
    ignoresSafeArea: Boolean,
    windowSafeLeftPx: Int,
    windowSafeRightPx: Int,
    windowSafeBottomPx: Int,
    insetBottomDp: Float,
    desiredHeightPx: Int,
    density: Float,
    offsetFromRootX: Int,
    offsetFromRootY: Int,
    hostScrollX: Int,
    hostScrollY: Int,
): HostedTabBarFrame? {
    if (rootW <= 0 || rootH <= 0) return null
    val protectSafeArea = !ignoresSafeArea
    val effLeftPx = if (protectSafeArea) windowSafeLeftPx else 0
    val effRightPx = if (protectSafeArea) windowSafeRightPx else 0
    val bottomInsetPx = (insetBottomDp * density).roundToInt().coerceAtLeast(0)
    val tabBottomPadPx = if (protectSafeArea) max(bottomInsetPx, windowSafeBottomPx) else bottomInsetPx
    val baseH = if (desiredHeightPx > 0) desiredHeightPx else (80f * density).roundToInt()
    val tabH = (baseH + tabBottomPadPx).coerceAtMost(rootH)
    if (tabH <= 0) return null
    val localL = -offsetFromRootX + hostScrollX
    val localT = (rootH - tabH) - offsetFromRootY + hostScrollY
    return HostedTabBarFrame(
        left = localL,
        top = localT,
        right = localL + rootW,
        bottom = localT + tabH,
        bottomPadPx = tabBottomPadPx,
        effLeftPx = effLeftPx,
        effRightPx = effRightPx,
    )
}

internal data class PageHeaderLayoutMetrics(
    val headerTopPadPx: Int,
    val effLeftPx: Int,
    val effRightPx: Int,
)

internal fun computePageHeaderTopPadPx(
    fitsContent: Boolean,
    ignoresSafeArea: Boolean,
    insetTopDp: Float,
    windowSafeTopPx: Int,
    windowSafeLeftPx: Int,
    windowSafeRightPx: Int,
    density: Float,
): PageHeaderLayoutMetrics {
    val protectSafeArea = !fitsContent && !ignoresSafeArea
    val effLeftPx = if (protectSafeArea) windowSafeLeftPx else 0
    val effRightPx = if (protectSafeArea) windowSafeRightPx else 0
    val topInsetPx = (insetTopDp * density).roundToInt().coerceAtLeast(0)
    val headerTopPadPx = if (protectSafeArea) max(topInsetPx, windowSafeTopPx) else topInsetPx
    return PageHeaderLayoutMetrics(headerTopPadPx, effLeftPx, effRightPx)
}

internal fun computeImeOverlapWindowPx(
    targetHeightPx: Int,
    effBottomInsetPx: Int,
    imeBottomInsetPx: Int,
    rootWindowHeightPx: Int,
    targetWindowTopPx: Int,
): Int {
    if (targetHeightPx <= 0 || imeBottomInsetPx <= 0 || rootWindowHeightPx <= 0) return 0
    val contentBottomPx = (targetHeightPx - effBottomInsetPx).coerceAtLeast(0)
    val viewBottomInWindow = targetWindowTopPx + contentBottomPx
    val visibleBottomInWindow = rootWindowHeightPx - imeBottomInsetPx
    return (viewBottomInWindow - visibleBottomInWindow).coerceIn(0, contentBottomPx)
}

internal fun computeImeOverlapDisplayFramePx(
    targetHeightPx: Int,
    effBottomInsetPx: Int,
    visibleFrameHeightPx: Int,
    visibleFrameBottomPx: Int,
    targetWindowTopPx: Int,
    targetScreenTopPx: Int = targetWindowTopPx,
): Int {
    if (targetHeightPx <= 0 || visibleFrameHeightPx <= 0) return 0
    val contentBottomPx = (targetHeightPx - effBottomInsetPx).coerceAtLeast(0)
    // `getWindowVisibleDisplayFrame` reports screen coordinates while `getLocationInWindow`
    // reports window coordinates. Subtract the window's screen top so split-screen and freeform
    // windows compare both edges in window coordinates.
    val windowScreenTopPx = targetScreenTopPx - targetWindowTopPx
    val visibleBottomInWindowPx = visibleFrameBottomPx - windowScreenTopPx
    val viewBottomInWindow = targetWindowTopPx + contentBottomPx
    return (viewBottomInWindow - visibleBottomInWindowPx).coerceIn(0, contentBottomPx)
}

internal fun computeDisplayFrameImeHeightPx(
    rootWindowHeightPx: Int,
    visibleFrameHeightPx: Int,
    visibleFrameBottomPx: Int,
    targetWindowTopPx: Int,
    targetScreenTopPx: Int = targetWindowTopPx,
): Int {
    if (rootWindowHeightPx <= 0 || visibleFrameHeightPx <= 0) return 0
    val windowScreenTopPx = targetScreenTopPx - targetWindowTopPx
    val visibleBottomInWindowPx = visibleFrameBottomPx - windowScreenTopPx
    return (rootWindowHeightPx - visibleBottomInWindowPx).coerceIn(0, rootWindowHeightPx)
}

/**
 * Computes the real OS keyboard frame in OS window dp (`[screenX, screenY, width, height]`),
 * matching React Native `endCoordinates`, writing directly into [out] with zero allocations.
 */
internal fun computeImeWindowFrameDp(
    rootWindowWidthPx: Int,
    rootWindowHeightPx: Int,
    imeLeftPx: Int,
    imeRightPx: Int,
    imeBottomPx: Int,
    density: Float,
    out: DoubleArray,
) {
    if (density <= 0f || rootWindowWidthPx <= 0 || rootWindowHeightPx <= 0) {
        out[0] = 0.0
        out[1] = 0.0
        out[2] = 0.0
        out[3] = 0.0
        return
    }
    val kbH = imeBottomPx.coerceIn(0, rootWindowHeightPx)
    val kbLeft = if (kbH > 0) imeLeftPx.coerceIn(0, rootWindowWidthPx) else 0
    val kbRight = if (kbH > 0) imeRightPx.coerceIn(0, rootWindowWidthPx - kbLeft) else 0
    val kbW = (rootWindowWidthPx - kbLeft - kbRight).coerceAtLeast(0)
    val kbTop = (rootWindowHeightPx - kbH).coerceAtLeast(0)
    out[0] = kbLeft.toDouble() / density
    out[1] = kbTop.toDouble() / density
    out[2] = kbW.toDouble() / density
    out[3] = kbH.toDouble() / density
}
