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
