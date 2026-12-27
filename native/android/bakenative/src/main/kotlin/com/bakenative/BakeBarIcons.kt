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

    fun forColors(status: Int, navigation: Int): Int {
        val dark = isDarkLuminance(status)
        if (navigation == status) return if (dark) WHITE else DARK
        return withNavigation(if (dark) WHITE else View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR, navigation)
    }

    /** The modal's status icons still belong to the page behind it. */
    fun withNavigation(icons: Int, color: Int): Int {
        val bit = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        return if (isDarkLuminance(color)) icons and bit.inv() else icons or bit
    }

    /**
     * The bits of [DARK] that hold for [window]. From Android 11 on, a window has two places for them, and
     * the new one does not report what an older library wrote into the old one.
     *
     * Android 11 to 14: the new place wins once it is used, but white there reads like "never used". So a
     * host with dark icons from its theme or the old place that sets both bars to white only through
     * `WindowInsetsController` still counts as dark.
     */
    fun of(window: Window): Int {
        val old = window.decorView.systemUiVisibility and DARK
        if (Build.VERSION.SDK_INT < 30) return old
        val new = Insets30.darkIcons(window)
        if (Build.VERSION.SDK_INT < 35) return if (new != WHITE) new else old
        // From Android 15 on, the theme is in both places, so the one that differs from it is the host's choice.
        val theme = ofTheme(window)
        return theme xor ((new xor theme) or (old xor theme))
    }

    /**
     * Whether Android itself made the navigation buttons of [window] dark. It does so from Android 15 on (`targetSdk` 35)
     * when the window gets a light background, until somebody sets a color for the navigation bar.
     */
    fun androidDarkensButtons(window: Window): Boolean =
        Build.VERSION.SDK_INT >= 35 && Insets30.forcedDarkNavigation(window)

    /** The bits of [DARK] that the user sees: [of], and what Android does itself. */
    fun shown(window: Window): Int =
        if (androidDarkensButtons(window)) of(window) or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else of(window)

    private fun ofTheme(window: Window): Int {
        val theme = window.context.obtainStyledAttributes(
            intArrayOf(android.R.attr.windowLightStatusBar, android.R.attr.windowLightNavigationBar),
        )
        val status = if (theme.getBoolean(0, false)) View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR else 0
        val navigation = if (theme.getBoolean(1, false)) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0
        theme.recycle()
        return status or navigation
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

/** BottomSheet draws inside this edge-to-edge modal. A legacy floating dialog has its own window. */
internal fun BakeNativeRootView.syncModalBarIcons() {
    val modal = modalState.dialog?.window ?: return
    // A dialog covers the tab bar, so it keeps the page's contrast on both transparent bars.
    val icons = if (savedWindowChrome != null && lastSyncedBarColor != lastSyncedNavigationBarColor) {
        BakeBarIcons.forColors(lastSyncedWindowChromeBg, lastSyncedWindowChromeBg)
    } else {
        BakeBarIcons.shown(hostActivity()?.window ?: return)
    }
    val strip = if (Build.VERSION.SDK_INT < 35) modalState.bottomStripColor(density) else 0
    BakeBarIcons.set(modal, if (strip == 0) icons else BakeBarIcons.withNavigation(icons, strip))
}
