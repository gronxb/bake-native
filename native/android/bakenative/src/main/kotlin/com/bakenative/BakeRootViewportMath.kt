package com.bakenative

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

internal const val MEASURE_MODE_UNSPECIFIED: Int = 0
internal const val MEASURE_MODE_EXACTLY: Int = 1
internal const val MEASURE_MODE_AT_MOST: Int = 2
internal const val DEFERRED_LOAD_WARNING_DELAY_MS: Long = 2_000L

internal fun buildDeferredLoadLabel(source: String?, screen: String?): String {
    val cleanSource = source?.trim().orEmpty().ifEmpty { "bundle" }
    val cleanScreen = screen?.trim().orEmpty()
    return if (cleanScreen.isEmpty()) cleanSource else "$cleanSource (screen=$cleanScreen)"
}

internal fun shouldScheduleDeferredLoadWarning(
    isDebugBuild: Boolean,
    hasPendingDeferredLoad: Boolean,
    widthPx: Int,
    heightPx: Int,
    fitsContent: Boolean,
): Boolean = isDebugBuild && hasPendingDeferredLoad && !hasUsableLayoutSize(widthPx, heightPx, fitsContent)

internal fun formatDeferredLoadWarning(
    targetLabel: String,
    widthPx: Int,
    heightPx: Int,
    fitsContent: Boolean,
): String {
    val label = targetLabel.trim().ifEmpty { "BakeNativeRootView" }
    val requirement = if (fitsContent) "width > 0" else "width > 0 and height > 0"
    return "BakeNativeRootView ($label) is still waiting for a usable layout size " +
        "(${widthPx}x${heightPx}px; requires $requirement) after ${DEFERRED_LOAD_WARNING_DELAY_MS}ms. " +
        "Bundle load remains deferred; check that the view is visible and given non-zero layout bounds."
}

/**
 * Pure, zero-allocation state for clipping raw window system-bar insets to a root view's window
 * bounds across layout passes and ancestor scroll notifications, with an explicit re-entrancy guard.
 */
internal class BakeSafeAreaClipState {
    val windowLocationScratch = IntArray(2)
    val clippedSafeAreaScratch = IntArray(4)
    var hasWindowInsets: Boolean = false
    var updatingSafeAreaFromScroll: Boolean = false
    var rawTopPx: Int = 0
    var rawRightPx: Int = 0
    var rawBottomPx: Int = 0
    var rawLeftPx: Int = 0
    var clippedTopPx: Int = 0
    var clippedRightPx: Int = 0
    var clippedBottomPx: Int = 0
    var clippedLeftPx: Int = 0

    fun setRawInsets(topPx: Int, rightPx: Int, bottomPx: Int, leftPx: Int) {
        rawTopPx = topPx
        rawRightPx = rightPx
        rawBottomPx = bottomPx
        rawLeftPx = leftPx
        hasWindowInsets = true
    }

    fun reset() {
        hasWindowInsets = false
        updatingSafeAreaFromScroll = false
    }

    fun recomputeClipped(
        posX: Int,
        posY: Int,
        viewWidth: Int,
        viewHeight: Int,
        rootWidth: Int,
        rootHeight: Int,
    ): Boolean {
        val clipped = clippedSafeAreaScratch
        if (viewWidth > 0 && viewHeight > 0 && rootWidth > 0 && rootHeight > 0) {
            clipSafeAreaInsetsPx(
                rawTopPx, rawRightPx, rawBottomPx, rawLeftPx,
                posX, posY, viewWidth, viewHeight, rootWidth, rootHeight, clipped,
            )
        } else {
            clipped[0] = rawTopPx
            clipped[1] = rawRightPx
            clipped[2] = rawBottomPx
            clipped[3] = rawLeftPx
        }
        val changed = clipped[0] != clippedTopPx ||
            clipped[1] != clippedRightPx ||
            clipped[2] != clippedBottomPx ||
            clipped[3] != clippedLeftPx
        if (changed) {
            clippedTopPx = clipped[0]
            clippedRightPx = clipped[1]
            clippedBottomPx = clipped[2]
            clippedLeftPx = clipped[3]
        }
        return changed
    }

    inline fun onAncestorScroll(
        fitsContent: Boolean,
        viewWidth: Int,
        viewHeight: Int,
        rootWidth: Int,
        rootHeight: Int,
        readLocationInWindow: (IntArray) -> Unit,
        onSafeAreaChanged: () -> Unit,
    ): Boolean {
        if (updatingSafeAreaFromScroll || !hasWindowInsets || fitsContent || viewWidth <= 0 || viewHeight <= 0) {
            return false
        }
        updatingSafeAreaFromScroll = true
        try {
            val pos = windowLocationScratch
            if (rootWidth > 0 && rootHeight > 0) {
                readLocationInWindow(pos)
            } else {
                pos[0] = 0
                pos[1] = 0
            }
            if (!recomputeClipped(pos[0], pos[1], viewWidth, viewHeight, rootWidth, rootHeight)) {
                return false
            }
            onSafeAreaChanged()
            return true
        } finally {
            updatingSafeAreaFromScroll = false
        }
    }
}

internal fun computeEffectiveSafeInsetsPx(
    fitsContent: Boolean,
    ignoresSafeArea: Boolean,
    headerVisible: Boolean,
    tabVisible: Boolean,
    windowSafeTopPx: Int,
    windowSafeRightPx: Int,
    windowSafeBottomPx: Int,
    windowSafeLeftPx: Int,
    hasExplicitSafeAreaInsets: Boolean = false,
): IntArray {
    if (fitsContent || ignoresSafeArea || hasExplicitSafeAreaInsets) return intArrayOf(0, 0, 0, 0)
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
 * Computes the portion of window system-bar insets (`[top, right, bottom, left]`) that actually
 * overlaps a view positioned at `(posX, posY)` with size `(viewWidth, viewHeight)` inside a
 * window of size `(rootWidth, rootHeight)`. Writes into [out] without allocating.
 */
internal fun clipSafeAreaInsetsPx(
    rawTopPx: Int,
    rawRightPx: Int,
    rawBottomPx: Int,
    rawLeftPx: Int,
    posX: Int,
    posY: Int,
    viewWidth: Int,
    viewHeight: Int,
    rootWidth: Int,
    rootHeight: Int,
    out: IntArray,
) {
    if (viewWidth <= 0 || viewHeight <= 0 || rootWidth <= 0 || rootHeight <= 0) {
        out[0] = rawTopPx
        out[1] = rawRightPx
        out[2] = rawBottomPx
        out[3] = rawLeftPx
        return
    }
    val viewRight = posX + viewWidth
    val viewBottom = posY + viewHeight
    out[0] = when {
        rawTopPx <= 0 || viewBottom <= 0 || posY >= rawTopPx -> 0
        posY >= 0 -> (rawTopPx - posY).coerceAtMost(viewHeight)
        else -> rawTopPx.coerceAtMost(viewBottom)
    }
    out[1] = when {
        rawRightPx <= 0 || posX >= rootWidth || viewRight <= rootWidth - rawRightPx -> 0
        viewRight <= rootWidth -> (rawRightPx - (rootWidth - viewRight)).coerceAtMost(viewWidth)
        else -> rawRightPx.coerceAtMost(rootWidth - posX)
    }
    out[2] = when {
        rawBottomPx <= 0 || posY >= rootHeight || viewBottom <= rootHeight - rawBottomPx -> 0
        viewBottom <= rootHeight -> (rawBottomPx - (rootHeight - viewBottom)).coerceAtMost(viewHeight)
        else -> rawBottomPx.coerceAtMost(rootHeight - posY)
    }
    out[3] = when {
        rawLeftPx <= 0 || viewRight <= 0 || posX >= rawLeftPx -> 0
        posX >= 0 -> (rawLeftPx - posX).coerceAtMost(viewWidth)
        else -> rawLeftPx.coerceAtMost(viewRight)
    }
}

internal fun computeClippedSafeAreaInsetsPx(
    rawTopPx: Int,
    rawRightPx: Int,
    rawBottomPx: Int,
    rawLeftPx: Int,
    posX: Int,
    posY: Int,
    viewWidth: Int,
    viewHeight: Int,
    rootWidth: Int,
    rootHeight: Int,
): IntArray {
    val out = IntArray(4)
    clipSafeAreaInsetsPx(
        rawTopPx, rawRightPx, rawBottomPx, rawLeftPx,
        posX, posY, viewWidth, viewHeight, rootWidth, rootHeight, out,
    )
    return out
}

internal fun hasUsableLayoutSize(widthPx: Int, heightPx: Int, fitsContent: Boolean): Boolean =
    widthPx > 0 && (fitsContent || heightPx > 0)

internal fun hasUsableInitialSizeDp(widthDp: Float, heightDp: Float, fitsContent: Boolean): Boolean =
    widthDp.isFinite() && widthDp > 0f && (fitsContent || (heightDp.isFinite() && heightDp > 0f))

internal fun computeScreenSizeDp(
    realWidthPx: Int,
    realHeightPx: Int,
    fallbackWidthPx: Int,
    fallbackHeightPx: Int,
    density: Float,
): Pair<Double, Double>? {
    if (!density.isFinite() || density <= 0f) return null
    val wPx = if (realWidthPx > 0) realWidthPx else fallbackWidthPx
    val hPx = if (realHeightPx > 0) realHeightPx else fallbackHeightPx
    if (wPx <= 0 || hPx <= 0) return null
    return (wPx.toDouble() / density.toDouble()) to (hPx.toDouble() / density.toDouble())
}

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
    val hasExplicitSafeAreaInsets: Boolean = false,
    val insetRightDp: Float = 0f,
    val insetLeftDp: Float = 0f,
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
    val protectSafeArea = !input.fitsContent && !input.ignoresSafeArea && !input.hasExplicitSafeAreaInsets
    val leftInsetPx = (input.insetLeftDp * input.density).roundToInt().coerceAtLeast(0)
    val rightInsetPx = (input.insetRightDp * input.density).roundToInt().coerceAtLeast(0)
    val scrollLeft = if (protectSafeArea) input.windowSafeLeftPx else 0
    val scrollRightInset = if (protectSafeArea) input.windowSafeRightPx else 0
    val effLeftPx = if (protectSafeArea) max(leftInsetPx, input.windowSafeLeftPx) else leftInsetPx
    val effRightPx = if (protectSafeArea) max(rightInsetPx, input.windowSafeRightPx) else rightInsetPx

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
    val scrollRight = (w - scrollRightInset).coerceAtLeast(scrollLeft)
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
        scrollLeftPx = scrollLeft,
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
    hasExplicitSafeAreaInsets: Boolean = false,
    insetLeftDp: Float = 0f,
    insetRightDp: Float = 0f,
): HostedTabBarFrame? {
    if (rootW <= 0 || rootH <= 0) return null
    val protectSafeArea = !ignoresSafeArea && !hasExplicitSafeAreaInsets
    val leftInsetPx = (insetLeftDp * density).roundToInt().coerceAtLeast(0)
    val rightInsetPx = (insetRightDp * density).roundToInt().coerceAtLeast(0)
    val effLeftPx = if (protectSafeArea) max(leftInsetPx, windowSafeLeftPx) else leftInsetPx
    val effRightPx = if (protectSafeArea) max(rightInsetPx, windowSafeRightPx) else rightInsetPx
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
    hasExplicitSafeAreaInsets: Boolean = false,
    insetLeftDp: Float = 0f,
    insetRightDp: Float = 0f,
): PageHeaderLayoutMetrics {
    val protectSafeArea = !fitsContent && !ignoresSafeArea && !hasExplicitSafeAreaInsets
    val leftInsetPx = (insetLeftDp * density).roundToInt().coerceAtLeast(0)
    val rightInsetPx = (insetRightDp * density).roundToInt().coerceAtLeast(0)
    val effLeftPx = if (protectSafeArea) max(leftInsetPx, windowSafeLeftPx) else leftInsetPx
    val effRightPx = if (protectSafeArea) max(rightInsetPx, windowSafeRightPx) else rightInsetPx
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
): Int {
    if (targetHeightPx <= 0 || visibleFrameHeightPx <= 0) return 0
    val contentBottomPx = (targetHeightPx - effBottomInsetPx).coerceAtLeast(0)
    val viewBottomInWindow = targetWindowTopPx + contentBottomPx
    return (viewBottomInWindow - visibleFrameBottomPx).coerceIn(0, contentBottomPx)
}
