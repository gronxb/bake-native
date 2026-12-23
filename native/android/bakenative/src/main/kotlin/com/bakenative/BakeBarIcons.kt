package com.bakenative

import android.os.Build
import android.view.View
import android.view.Window
import com.bakenative.newer.Insets30

/**
 * The icons of the status bar and the navigation bar. Android draws them white unless the front window
 * asks for dark ones, so a dialog of ours asks for the same as the window of the page.
 */
@Suppress("DEPRECATION")
internal object BakeBarIcons {
    const val WHITE = 0
    const val DARK = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR

    /**
     * The bits of [DARK] that hold for [window]. From Android 11 on, a window has two places for them, and
     * the new one does not report what a theme or an older library wrote into the old one.
     */
    fun of(window: Window): Int {
        val flags = window.decorView.systemUiVisibility and DARK
        return if (Build.VERSION.SDK_INT >= 30) flags or Insets30.darkIcons(window) else flags
    }

    /** Writes both places, and leaves every other flag of [window] as it is. */
    fun set(window: Window, icons: Int) {
        val decor = window.decorView
        val flags = decor.systemUiVisibility
        val next = (flags and DARK.inv()) or icons
        if (next != flags) decor.systemUiVisibility = next
        if (Build.VERSION.SDK_INT >= 30) Insets30.setDarkIcons(window, icons)
    }
}

/** An open modal or sheet covers the bars, so its window decides about their icons. */
internal fun BakeNativeRootView.syncDialogBarIcons() {
    val modal = modalState.dialog?.window
    val sheet = sheetState.dialog?.window
    if (modal == null && sheet == null) return
    val icons = BakeBarIcons.of(hostActivity()?.window ?: return)
    modal?.let { BakeBarIcons.set(it, icons) }
    sheet?.let { BakeBarIcons.set(it, icons) }
}
