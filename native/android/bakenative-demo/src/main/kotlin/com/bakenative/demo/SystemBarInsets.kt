package com.bakenative.demo

import android.os.Build
import android.view.WindowInsets
import kotlin.math.max

// The insets by type, and `WindowInsets.CONSUMED`, exist from Android 11 on.

/** Left, top, right and bottom of the system bars and the display cutout. */
@Suppress("DEPRECATION")
internal fun barInsets(insets: WindowInsets): IntArray {
    if (Build.VERSION.SDK_INT >= 30) {
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        return intArrayOf(bars.left, bars.top, bars.right, bars.bottom)
    }
    val cutout = insets.displayCutout
    return intArrayOf(
        max(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0),
        max(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0),
        max(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0),
        max(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0),
    )
}

@Suppress("DEPRECATION")
internal fun allConsumed(insets: WindowInsets): WindowInsets =
    if (Build.VERSION.SDK_INT >= 30) {
        WindowInsets.CONSUMED
    } else {
        insets.consumeSystemWindowInsets().consumeStableInsets().consumeDisplayCutout()
    }

/** Whether a system bar covers a part of the window now. */
@Suppress("DEPRECATION")
internal fun hasSystemBars(insets: WindowInsets): Boolean {
    if (Build.VERSION.SDK_INT >= 30) {
        return insets.isVisible(WindowInsets.Type.statusBars()) || insets.isVisible(WindowInsets.Type.navigationBars())
    }
    return insets.hasSystemWindowInsets()
}

/** Left, top, right and bottom in px of the system bars, also while they are hidden. */
@Suppress("DEPRECATION")
internal fun barSizes(insets: WindowInsets): IntArray {
    if (Build.VERSION.SDK_INT >= 30) {
        val bars = insets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars())
        return intArrayOf(bars.left, bars.top, bars.right, bars.bottom)
    }
    return intArrayOf(insets.stableInsetLeft, insets.stableInsetTop, insets.stableInsetRight, insets.stableInsetBottom)
}
