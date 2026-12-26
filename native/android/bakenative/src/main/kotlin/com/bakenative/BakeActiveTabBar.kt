package com.bakenative

import android.view.View
import android.view.ViewGroup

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
