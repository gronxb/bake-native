package com.bakenative

import android.os.Build
import android.view.View
import android.view.Window
import android.view.WindowInsetsController
import androidx.activity.ComponentActivity
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Which icons hold for a window whose theme asks for dark status bar icons and white navigation bar icons. */
@Suppress("DEPRECATION")
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30, 34, 35])
class BakeBarIconsTest {
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java)
    private val window: Window = controller.get().run {
        setTheme(android.R.style.Theme_Material_Light_LightStatusBar)
        controller.setup()
        window
    }

    @After
    fun tearDown() {
        controller.pause().stop().destroy()
    }

    private fun set(bits: Int) = window.insetsController!!.setSystemBarsAppearance(bits, STATUS_30 or NAVIGATION_30)

    @Test
    fun theIconsOfTheTheme() {
        assertEquals("the theme is in the old place", STATUS, window.decorView.systemUiVisibility and BakeBarIcons.DARK)
        assertEquals(STATUS, BakeBarIcons.of(window))
    }

    @Test
    fun aHostThatSwapsTheIconsInTheNewPlace() {
        set(NAVIGATION_30)
        assertEquals(NAVIGATION, BakeBarIcons.of(window))
    }

    /** Before Android 15 the platform reports the same for this host as for one that never set anything. */
    @Test
    fun aHostThatSetsWhiteOnlyInTheNewPlace() {
        set(0)
        val expected = if (Build.VERSION.SDK_INT >= 35) BakeBarIcons.WHITE else STATUS
        assertEquals(expected, BakeBarIcons.of(window))
    }

    @Test
    fun aHostThatSetsTheIconsInTheOldPlace() {
        val decor = window.decorView
        for (icons in listOf(BakeBarIcons.WHITE, NAVIGATION, BakeBarIcons.DARK)) {
            decor.systemUiVisibility = (decor.systemUiVisibility and BakeBarIcons.DARK.inv()) or icons
            assertEquals(icons, BakeBarIcons.of(window))
        }
    }

    @Test
    fun whatWeWriteIsWhatHolds() {
        for (icons in listOf(BakeBarIcons.WHITE, NAVIGATION, BakeBarIcons.DARK, STATUS)) {
            BakeBarIcons.set(window, icons)
            assertEquals(icons, BakeBarIcons.of(window))
        }
    }

    private companion object {
        const val STATUS = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        const val NAVIGATION = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        const val STATUS_30 = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
        const val NAVIGATION_30 = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
    }
}
