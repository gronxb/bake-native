package com.bakenative

import android.view.View
import android.view.ViewGroup
import kotlin.math.roundToInt

/** Android can set only one button contrast across the width of the navigation bar. */
internal fun View.coversBottomStrip(page: ViewGroup, inset: Int): Boolean =
    inset > 0 && parent === page && visibility == View.VISIBLE && left == 0 && right == page.width &&
        bottom == page.height && height >= inset

// Reading View.matrix would materialize a Matrix in the commit path.
private fun BakeView.isAtRest(): Boolean =
    alpha == 1f && groupAlpha == 255 && translationX == 0f && translationY == 0f &&
        scaleX == 1f && scaleY == 1f && rotation == 0f && rotationX == 0f && rotationY == 0f &&
        BakeStickyHelper.activeAnimationMatrix(this) == null

/** Follow the frontmost box at the bottom, through clear wrappers only. Zero keeps the host's icons. */
internal fun ModalOverlayState.bottomStripColor(density: Float): Int {
    val window = container ?: return 0
    val layer = hoistedModals.lastOrNull() ?: return 0
    if (!layer.isModal) return 0
    val modal = layer.view as? BakeModalView ?: return 0
    val inset = (lastInsetBottom * density).roundToInt()
    if (!modal.coversBottomStrip(window, inset) || !modal.isAtRest()) return 0
    return modal.bottomSurfaceColor(inset)
}

private fun BakeModalView.bottomSurfaceColor(inset: Int): Int {
    var page: BakeView = this
    while (true) {
        var front: View? = null
        // Android draws higher Z in front. At equal Z the later child wins, so visit it first.
        for (i in page.childCount - 1 downTo 0) {
            val child = page.getChildAt(i)
            if (child.visibility != View.VISIBLE || child.bottom <= page.height - inset || child.alpha == 0f) continue
            if (front == null || child.z > front.z) front = child
        }
        val surface = front as? BakeView ?: return 0
        if (!surface.coversBottomStrip(page, inset) || !surface.isAtRest() || surface.hasBackgroundImage ||
            surface.box.gradStopCount >= 2 || surface.box.radii[4] > 0f || surface.box.radii[6] > 0f
        ) return 0
        if (surface.hasBackground) return if (surface.backgroundArgb ushr 24 == 255) surface.backgroundArgb else 0
        page = surface
    }
}
