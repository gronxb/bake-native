package com.bakenative

import android.os.Build
import android.view.ViewTreeObserver
import com.bakenative.newer.Insets30

/**
 * Writes where the keyboard is in the window, in dp: x, y, width and height. The page gets it as `endCoordinates`. It does
 * not depend on the root, which can be a card that the keyboard does not even touch. A closed keyboard is at the bottom
 * edge, without a height. [out] keeps this free of allocations: it runs in each frame of a movement.
 */
internal fun imeFrameInWindowDp(
    windowWidthPx: Int,
    windowHeightPx: Int,
    imeLeftPx: Int,
    imeRightPx: Int,
    imeBottomPx: Int,
    density: Float,
    out: DoubleArray,
) {
    if (density <= 0f || windowWidthPx <= 0 || windowHeightPx <= 0) return out.fill(0.0)
    val heightPx = imeBottomPx.coerceIn(0, windowHeightPx)
    val leftPx = if (heightPx > 0) imeLeftPx.coerceIn(0, windowWidthPx) else 0
    val rightPx = if (heightPx > 0) imeRightPx.coerceIn(0, windowWidthPx - leftPx) else 0
    out[0] = leftPx.toDouble() / density
    out[1] = (windowHeightPx - heightPx).toDouble() / density
    out[2] = (windowWidthPx - leftPx - rightPx).toDouble() / density
    out[3] = heightPx.toDouble() / density
}

/** [imeFrameInWindowDp] for a keyboard that reaches [imePx] into the window of the page, or of the dialog on top of it. */
internal fun BakeNativeRootView.readImeFrameDp(imePx: Int, out: DoubleArray) {
    val surface = imeOverlay()?.takeIf { it.isAttachedToWindow } ?: this
    val window = surface.rootView
    val insets = if (Build.VERSION.SDK_INT >= 30 && imePx > 0) surface.rootWindowInsets else null
    val leftPx = if (Build.VERSION.SDK_INT >= 30 && insets != null) Insets30.imeLeft(insets) else 0
    val rightPx = if (Build.VERSION.SDK_INT >= 30 && insets != null) Insets30.imeRight(insets) else 0
    imeFrameInWindowDp(window.width, window.height, leftPx, rightPx, imePx, density, out)
}

/**
 * The host can scroll, move or resize the root while the keyboard stands still. No inset changes then, and for a parent
 * that moves not even a layout of the root runs, so this looks before each frame. It is there only while the page has an
 * open keyboard, and tells the page only of a change.
 */
internal class ImePositionWatch(private val root: BakeNativeRootView) : ViewTreeObserver.OnPreDrawListener {
    private var observed: ViewTreeObserver? = null
    private var toldOverlapPx = 0
    private val toldFrameDp = DoubleArray(4)
    private val frameDp = DoubleArray(4)

    /** The page is told this now. Gives the place of the keyboard that belongs to it: the same array each time. */
    fun told(overlapPx: Int, imePx: Int, visible: Boolean): DoubleArray {
        toldOverlapPx = overlapPx
        root.readImeFrameDp(imePx, toldFrameDp)
        if (visible && root.isAttachedToWindow) start() else stop()
        return toldFrameDp
    }

    private fun start() {
        if (observed?.isAlive == true) return
        observed = root.viewTreeObserver.also { it.addOnPreDrawListener(this) }
    }

    fun stop() {
        val observer = observed ?: return
        observed = null
        // The one of a view that was not in a window yet has handed its listeners on.
        (if (observer.isAlive) observer else root.viewTreeObserver).removeOnPreDrawListener(this)
    }

    override fun onPreDraw(): Boolean {
        if (root.imeBottomInsetPx > 0 && root.isImeSettled()) {
            val overlapPx = root.computeImeOverlapPx()
            root.readImeFrameDp(root.imeBottomInsetPx, frameDp)
            if (overlapPx != toldOverlapPx || !frameDp.contentEquals(toldFrameDp)) {
                root.imeState.imeAnimTargetOverlapPx = overlapPx
                root.imeState.below30.overlapPx = overlapPx
                root.emitKeyboardEvent("didShow", overlapPx, progress = 1f)
            }
        }
        return true
    }
}

/** The page was told the end of the last movement, and no new one is on its way. That one tells the page itself. */
private fun BakeNativeRootView.isImeSettled(): Boolean {
    if (Build.VERSION.SDK_INT >= 30) return imeState.imeInsetsGate.isSettledAt(imeBottomInsetPx)
    val below30 = imeState.below30
    val motion = below30.motion ?: return false
    return !motion.isRunning && !motion.isUnsettled && !below30.question.isOpen
}
