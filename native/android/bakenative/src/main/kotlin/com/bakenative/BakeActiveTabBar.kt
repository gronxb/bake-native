package com.bakenative

import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.View
import android.view.ViewGroup
import androidx.core.graphics.ColorUtils
import kotlin.math.roundToInt

/**
 * The bar that shows. A hidden one keeps its place at the bottom until another one shows.
 * [bars] are those whose node lives, the first made first. [current] is one that still has a parent, or null.
 */
internal fun activeTabBar(current: BakeTabBarView?, bars: List<BakeTabBarView>, page: ViewGroup): BakeTabBarView? {
    if (current?.visibility == View.VISIBLE) return current
    for (i in bars.indices) {
        val bar = bars[i]
        if (bar.visibility == View.VISIBLE && bar.parent != null && (bar.pinnedToRoot || bar.isIn(page))) return bar
    }
    return current
}

private fun View.isIn(group: ViewGroup): Boolean {
    var above = parent
    while (above != null && above !== group) above = above.parent
    return above != null
}

/** Changes outside a document commit use the page color we already have. */
internal fun BakeNativeRootView.refreshTabBarStrip() {
    if (Build.VERSION.SDK_INT < 35 && pinnedTabBar != null && syncsHostWindowChrome &&
        !fitsContent && !ignoresSafeArea && lastSyncedPageBg != 0
    ) {
        syncWindowColors(lastSyncedPageBg)
    }
}

/** Android paints one color across the entire navigation strip. A bar hosted by a page
 * underneath the active screen, or one that misses the bottom of the window, cannot supply it. */
internal fun BakeNativeRootView.bottomBarColor(page: Int): Int {
    val tab = pinnedTabBar ?: return page
    if (imeBottomInsetPx > 0 || windowSafeBottomPx <= 0 || tab.parent !== this || tab.visibility != View.VISIBLE ||
        tab.bottom != height || tab.height < windowSafeBottomPx || tab.left != 0 || tab.right != width
    ) return page
    val window = rootView
    val place = laidOutPlaceInWindow()
    if (xOf(place) != 0 || width != window.width || yOf(place) + height != window.height) return page
    val color = (tab.background as? ColorDrawable)?.color ?: return page
    val alpha = ((color ushr 24) * tab.alpha).roundToInt().coerceIn(0, 255)
    return when (alpha) {
        0 -> page
        255 -> color
        else -> ColorUtils.compositeColors(ColorUtils.setAlphaComponent(color, alpha), page)
    }
}
