package com.bakenative.newer

import android.view.View
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import androidx.annotation.RequiresApi

/** The insets by type of Android 11, and the bars and the keyboard they stand for. */
@RequiresApi(30)
@Suppress("DEPRECATION")
internal object Insets30 {
    private const val LIGHT_STATUS = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
    private const val LIGHT_NAVIGATION = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS

    /** Android's `APPEARANCE_FORCE_LIGHT_NAVIGATION_BARS` (API 35). It is not in the SDK, but the public getter reports it. */
    private const val FORCED_LIGHT_NAVIGATION = 1 shl 9

    @JvmStatic
    fun imeBottom(insets: WindowInsets): Int = insets.getInsets(WindowInsets.Type.ime()).bottom

    @JvmStatic
    fun imeVisible(insets: WindowInsets): Boolean = insets.isVisible(WindowInsets.Type.ime())

    @JvmStatic
    fun hideIme(view: View) {
        view.windowInsetsController?.hide(WindowInsets.Type.ime())
    }

    /** Top, right, bottom and left of the system bars and the display cutout. */
    @JvmStatic
    fun safeArea(insets: WindowInsets): IntArray {
        val ins = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        return intArrayOf(ins.top, ins.right, ins.bottom, ins.left)
    }

    /** The bars of [window] with dark icons, in the bits of [View.setSystemUiVisibility]. */
    @JvmStatic
    fun darkIcons(window: Window): Int {
        val bars = window.insetsController?.systemBarsAppearance ?: 0
        val status = if (bars and LIGHT_STATUS != 0) View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR else 0
        return if (bars and LIGHT_NAVIGATION != 0) status or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else status
    }

    @JvmStatic
    fun forcedDarkNavigation(window: Window): Boolean =
        (window.insetsController?.systemBarsAppearance ?: 0) and FORCED_LIGHT_NAVIGATION != 0

    /** Takes the bits that [darkIcons] gives. */
    @JvmStatic
    fun setDarkIcons(window: Window, icons: Int) {
        val status = if (icons and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR != 0) LIGHT_STATUS else 0
        val navigation = if (icons and View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR != 0) LIGHT_NAVIGATION else 0
        window.insetsController?.setSystemBarsAppearance(status or navigation, LIGHT_STATUS or LIGHT_NAVIGATION)
    }
}
