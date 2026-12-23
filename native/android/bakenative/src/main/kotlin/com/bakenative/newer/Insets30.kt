package com.bakenative.newer

import android.view.View
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import androidx.annotation.RequiresApi

/** The insets by type of Android 11, and the bars and the keyboard they stand for. */
@RequiresApi(30)
internal object Insets30 {
    private const val LIGHT_BARS = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS

    @JvmStatic
    fun imeBottom(insets: WindowInsets): Int = insets.getInsets(WindowInsets.Type.ime()).bottom

    @JvmStatic
    fun imeLeft(insets: WindowInsets): Int = insets.getInsets(WindowInsets.Type.ime()).left

    @JvmStatic
    fun imeRight(insets: WindowInsets): Int = insets.getInsets(WindowInsets.Type.ime()).right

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

    @JvmStatic
    fun hasBarsController(window: Window): Boolean = window.insetsController != null

    @JvmStatic
    fun barsAppearance(window: Window): Int = window.insetsController?.systemBarsAppearance ?: 0

    /** Sets only whether the bars are light, from the same bits of [appearance]. */
    @JvmStatic
    fun setLightBars(window: Window, appearance: Int) {
        window.insetsController?.setSystemBarsAppearance(appearance and LIGHT_BARS, LIGHT_BARS)
    }

    @JvmStatic
    fun setLightBars(window: Window, light: Boolean) = setLightBars(window, if (light) LIGHT_BARS else 0)
}
