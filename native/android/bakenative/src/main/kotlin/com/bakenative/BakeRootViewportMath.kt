package com.bakenative

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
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

/**
 * The part of each system bar (top, right, bottom, left) that overlaps the box of a root in its window.
 * Never more than the box, and 0 for a bar that does not touch it.
 *
 * [barsPx] are the bars of the window. [givenPx] are the insets that reached the root: a parent takes
 * out what it keeps clear itself, and Compose also what lies between its view and the window's edge.
 * They limit the overlap, so that neither is counted twice.
 */
internal fun barsOverRootPx(
    barsPx: IntArray,
    givenPx: IntArray,
    left: Int,
    top: Int,
    width: Int,
    height: Int,
    windowWidth: Int,
    windowHeight: Int,
): IntArray {
    val right = left + width
    val bottom = top + height
    if (right <= 0 || bottom <= 0 || left >= windowWidth || top >= windowHeight) return IntArray(4)
    fun part(side: Int, from: Int, to: Int) = (to - from).coerceIn(0, max(0, givenPx[side]))
    return intArrayOf(
        part(0, max(top, 0), min(bottom, barsPx[0])),
        part(1, max(left, windowWidth - barsPx[1]), min(right, windowWidth)),
        part(2, max(top, windowHeight - barsPx[2]), min(bottom, windowHeight)),
        part(3, max(left, 0), min(right, barsPx[3])),
    )
}

/**
 * The bottom bar below API 30, where a window with adjustResize has the keyboard in its system inset. [reachedPx] is the
 * system inset that reached a view, after its parents took their part. The window's own insets say how much of it is the
 * keyboard. The stable inset of the view does not: the window's top view keeps that one for itself. Without the window's
 * insets both of its numbers are 0. A bar that is hidden counts while the keyboard is open, because the stable inset has it.
 */
internal fun barBottomBelow30(reachedPx: Int, windowSystemPx: Int, windowStablePx: Int): Int =
    max(0, reachedPx - max(0, windowSystemPx - windowStablePx))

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
