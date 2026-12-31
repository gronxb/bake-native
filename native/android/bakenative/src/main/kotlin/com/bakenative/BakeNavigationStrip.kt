package com.bakenative

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.View
import android.view.Window

/** The alpha with which Android 15 and later draw the color of a window under the navigation buttons. */
private const val STRIP_ALPHA = 0xCC

/**
 * Gives the navigation bar of [win] the color [bar], or what stands for it from Android 15 on.
 *
 * There Android gives a light window dark buttons by a flag of its own, which wins over [BakeBarIcons]. Setting a color
 * clears the flag and keeps Android from setting it again. So this comes after the background of the window. Android
 * draws the color with its own alpha there, and only under buttons. With the color of the [page], the strip is what a
 * window of that color has without us. A transparent one would give it another shade.
 */
@Suppress("DEPRECATION")
internal fun setNavigationBarColor(win: Window, page: Int, bar: Int) {
    if (Build.VERSION.SDK_INT < 35) {
        win.navigationBarColor = bar
        return
    }
    win.navigationBarColor = page
    // A window that is not edge to edge tells the color, and draws it as it is.
    if (bar != page && win.navigationBarColor != Color.TRANSPARENT) win.navigationBarColor = bar
}

/** The color that gives [win], with this color as its [background], the navigation bar back that it has now. */
@Suppress("DEPRECATION")
internal fun navigationBarColorOf(win: Window, background: Int?): Int {
    val told = win.navigationBarColor
    if (Build.VERSION.SDK_INT < 35) return told
    val strip = win.decorView.findViewById<View>(android.R.id.navigationBarBackground)?.takeIf { it.visibility == View.VISIBLE }
    val drawn = (strip?.background as? ColorDrawable)?.color
    return navigationBarColorToRestore(told, drawn, background?.takeIf { BakeBarIcons.androidDarkensButtons(win) })
}

/**
 * [told]: what the window says. An edge-to-edge window says "transparent", whatever it draws. [drawn]: the strip on the
 * screen, or null without one. [followed]: the background when Android is known to take the color from it.
 */
internal fun navigationBarColorToRestore(told: Int, drawn: Int?, followed: Int?): Int = when {
    told != Color.TRANSPARENT -> told
    drawn == null -> followed ?: Color.TRANSPARENT
    // Any other alpha is the shade that Android draws for a transparent bar.
    drawn ushr 24 == STRIP_ALPHA -> drawn
    else -> Color.TRANSPARENT
}
