package com.bakenative

import android.graphics.Color
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.Window
import android.view.WindowInsetsController
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The icons of the status bar and the navigation bar. Android draws them white unless the front window
 * asks for dark ones, so each window of ours must ask: a white page or Modal would hide them.
 */
@Suppress("DEPRECATION")
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 29, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithFirstScreen::class],
    instrumentedPackages = ["com.bakenative"],
)
class SystemBarIconsTest {
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    private val activity = controller.get()
    private lateinit var root: BakeNativeRootView
    private lateinit var content: View

    @Before
    fun setUp() {
        activity.actionBar?.hide()
        // What the default theme of the test wrote there.
        activity.window.decorView.systemUiVisibility = 0
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        // The root is smaller than the window and not at its top.
        val page = FrameLayout(activity)
        page.addView(root, FrameLayout.LayoutParams(420, 260).apply { topMargin = 60 })
        activity.setContentView(page)
        val views = root.host.batchRegistry
        views.commit {
            views.createView(2L, HostNodeKind.View, 0)
            views.insertChild(1L, 2L, 0)
            views.setFrame(2L, 0f, 0f, 200f, 100f)
        }
        content = views.lookup(2L)!!
        rest()
    }

    @After
    fun tearDown() {
        ShadowRootWithModal.showSheet(root, null)
        ShadowRootWithModal.show(root, null)
        ShadowRootWithModal.reset()
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))

    /** What the host's own code does. */
    private fun setIcons(window: Window, darkStatus: Boolean, darkNavigation: Boolean) {
        if (Build.VERSION.SDK_INT >= 30) {
            val bits = (if (darkStatus) STATUS_30 else 0) or (if (darkNavigation) NAVIGATION_30 else 0)
            window.insetsController!!.setSystemBarsAppearance(bits, STATUS_30 or NAVIGATION_30)
        } else {
            val decor = window.decorView
            val other = decor.systemUiVisibility and (STATUS_23 or NAVIGATION_26).inv()
            decor.systemUiVisibility = other or
                (if (darkStatus) STATUS_23 else 0) or (if (darkNavigation) NAVIGATION_26 else 0)
        }
    }

    private fun icons(window: Window): String {
        val status: Boolean
        val navigation: Boolean
        if (Build.VERSION.SDK_INT >= 30) {
            val bits = window.insetsController!!.systemBarsAppearance
            status = bits and STATUS_30 != 0
            navigation = bits and NAVIGATION_30 != 0
        } else {
            val bits = window.decorView.systemUiVisibility
            status = bits and STATUS_23 != 0
            navigation = bits and NAVIGATION_26 != 0
        }
        return "status ${if (status) "dark" else "white"}, navigation ${if (navigation) "dark" else "white"}"
    }

    // Without its window a test has nothing to look at. That is an error of the setup, not of the icons.
    private fun modalWindow(): Window =
        checkNotNull(root.modalState.dialog?.window) { "setup failed: the modal has no window of its own" }

    private fun sheetWindow(height: Float): Window {
        val window = checkNotNull(root.sheetState.dialog?.window) {
            "setup failed: the sheet of $height has no window of its own"
        }
        check(window.isFloating == (height == 100f)) {
            "setup failed: the sheet of $height, floating: ${window.isFloating}, root ${root.height} px"
        }
        return window
    }

    @Test
    fun aRootThatOwnsTheWindowGivesAWhitePageDarkIconsAndADarkPageWhiteOnes() {
        val window = activity.window
        setIcons(window, darkStatus = false, darkNavigation = true)
        root.syncsHostWindowChrome = true
        root.syncSystemBarsToPageBackground(Color.WHITE)
        assertEquals("white page", "status dark, navigation dark", icons(window))
        root.syncSystemBarsToPageBackground(Color.BLACK)
        assertEquals("black page", "status white, navigation white", icons(window))
        root.syncsHostWindowChrome = false
        assertEquals("the host's own again", "status white, navigation dark", icons(window))
    }

    /** The host looks for the colour after each commit: the root's own, a page that fills it, or the canvas. */
    @Test
    fun theIconsFollowTheColourThatThePagePaints() {
        val page = content as BakeView
        root.syncsHostWindowChrome = true
        ShadowRootWithModal.canvas = Color.WHITE
        fun seen(paint: Int?): String {
            if (paint != null) page.applyVisual(paint, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
            root.syncSystemBarsToPageBackground()
            return "%08x, ".format(root.lastSyncedPageBg) + icons(activity.window)
        }
        val light = 0xFFF0F0F0.toInt()
        val dark = 0xFF101014.toInt()
        // Its box holds black, which is no answer.
        assertEquals("a page that never had a colour", "ffffffff, status dark, navigation dark", seen(null))
        assertEquals("a light page", "fff0f0f0, status dark, navigation dark", seen(light))
        assertEquals("a dark page", "ff101014, status white, navigation white", seen(dark))
        assertEquals("a page without a colour", "ffffffff, status dark, navigation dark", seen(Color.TRANSPARENT))
        assertEquals("a page that is half black", "ffffffff, status dark, navigation dark", seen(0x80000000.toInt()))
        ShadowRootWithModal.rootBackground = 0x40000000
        assertEquals("a root that shows a little, a dark page", "ff101014, status white, navigation white", seen(dark))
        assertEquals("a root that shows a little", "40000000, status white, navigation white", seen(Color.TRANSPARENT))
        ShadowRootWithModal.rootBackground = dark
        assertEquals("a dark root, a light page", "ff101014, status white, navigation white", seen(light))
    }

    /** On Android 9 and 10 one number holds the icons and the layout behind the bars. */
    @Test
    @Config(sdk = [28, 29])
    fun theOtherFlagsOfTheWindowStay() {
        val decor = activity.window.decorView
        val hosts = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        decor.systemUiVisibility = hosts
        root.syncsHostWindowChrome = true
        root.syncSystemBarsToPageBackground(Color.WHITE)
        assertEquals("white page", hosts or STATUS_23 or NAVIGATION_26, decor.systemUiVisibility)
        root.syncsHostWindowChrome = false
        assertEquals("the host's own again", hosts, decor.systemUiVisibility)
    }

    @Test
    fun anEmbeddedRootLeavesTheIconsOfTheHostAlone() {
        val window = activity.window
        setIcons(window, darkStatus = true, darkNavigation = false)
        root.syncSystemBarsToPageBackground(Color.BLACK)
        ShadowRootWithModal.show(root, content)
        rest()
        ShadowRootWithModal.show(root, null)
        rest()
        assertEquals("status dark, navigation white", icons(window))
    }

    @Test
    fun aModalHasTheIconsOfThePage() {
        for ((darkStatus, darkNavigation) in listOf(true to true, true to false, false to true, false to false)) {
            setIcons(activity.window, darkStatus, darkNavigation)
            ShadowRootWithModal.show(root, content)
            rest()
            assertEquals("modal", icons(activity.window), icons(modalWindow()))
            ShadowRootWithModal.show(root, null)
            rest()
        }
    }

    /** Themes and older libraries set the icons through the flags of the view, also on new versions. */
    @Test
    fun aModalHasTheIconsThatTheHostSetInTheOldWay() {
        activity.window.decorView.systemUiVisibility = STATUS_23 or NAVIGATION_26
        ShadowRootWithModal.show(root, content)
        rest()
        assertEquals("modal", "status dark, navigation dark", icons(modalWindow()))
    }

    @Test
    fun aRootThatGivesTheWindowBackKeepsIconsSetInTheOldWay() {
        activity.window.decorView.systemUiVisibility = STATUS_23 or NAVIGATION_26
        root.syncsHostWindowChrome = true
        root.syncSystemBarsToPageBackground(Color.BLACK)
        ShadowRootWithModal.show(root, content)
        rest()
        assertEquals("modal over a black page", "status white, navigation white", icons(modalWindow()))
        root.syncsHostWindowChrome = false
        assertEquals("the host's own again", "status dark, navigation dark", icons(activity.window))
    }

    @Test
    fun anOpenModalFollowsThePage() {
        root.syncsHostWindowChrome = true
        root.syncSystemBarsToPageBackground(Color.BLACK)
        ShadowRootWithModal.show(root, content)
        rest()
        assertEquals("black page", "status white, navigation white", icons(modalWindow()))
        root.syncSystemBarsToPageBackground(Color.WHITE)
        assertEquals("white page", "status dark, navigation dark", icons(modalWindow()))
    }

    /** The window of a sheet dims the page, and Android paints its bars black when it is as tall as the root. */
    @Test
    fun aSheetWithAWindowOfItsOwnKeepsWhiteIcons() {
        setIcons(activity.window, darkStatus = true, darkNavigation = true)
        val seen = listOf(100f, 300f).associateWith { height ->
            root.host.batchRegistry.commit { root.host.batchRegistry.setFrame(2L, 0f, 0f, 200f, height) }
            ShadowRootWithModal.showSheet(root, content)
            rest()
            val icons = icons(sheetWindow(height))
            ShadowRootWithModal.showSheet(root, null)
            rest()
            icons
        }
        val white = "status white, navigation white"
        assertEquals("the icons by height", mapOf(100f to white, 300f to white), seen)
    }

    private companion object {
        const val STATUS_23 = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        const val NAVIGATION_26 = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        const val STATUS_30 = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
        const val NAVIGATION_30 = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
    }
}
