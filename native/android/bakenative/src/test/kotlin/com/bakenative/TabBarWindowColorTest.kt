package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Below Android 15 the system navigation bar has its own background over the bottom of the app. */
@Suppress("DEPRECATION")
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "w400dp-h800dp-notnight-xhdpi",
    shadows = [ShadowRootWithFirstScreen::class],
    instrumentedPackages = ["com.bakenative"],
)
class TabBarWindowColorTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = activity.window
    private val decor = window.decorView
    private val host = FrameLayout(activity)
    private lateinit var root: BakeNativeRootView
    private val lightTab = Color.rgb(243, 237, 247)
    private val darkTab = Color.rgb(33, 31, 38)

    @Before
    fun setUp() {
        activity.actionBar?.hide()
        activity.setContentView(host)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        window.statusBarColor = Color.RED
        window.navigationBarColor = Color.BLUE
        BakeBarIcons.set(window, BakeBarIcons.WHITE)
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        ShadowRootWithModal.pageBackground = 0
        host.addView(root)
        val at = IntArray(2).also { host.getLocationInWindow(it) }
        root.layout(-at[0], -at[1], decor.width - at[0], decor.height - at[1])
        assertTrue("setup: full window", root.width > 0 && root.height > 0)
        root.windowSafeBottomPx = 63
        root.syncsHostWindowChrome = true
        ShadowRootWithModal.pageBackground = Color.WHITE
    }

    @After
    fun tearDown() {
        ShadowRootWithModal.show(root, null)
        root.nativeHandle = 0L
        root.destroy()
        ShadowRootWithModal.reset()
        controller.pause().stop().destroy()
    }

    private fun bar(): BakeTabBarView {
        val bar = root.host.createView(VIEW_KIND_TABBAR) as BakeTabBarView
        root.host.setCustomPayload(bar, 0, """{"items":[{"id":"home","title":"Home"}]}""")
        root.host.insertChild(root.pageScrollView, bar, 0)
        return bar
    }

    private fun checkBars(stage: String, bottom: Int, icons: Int = BakeBarIcons.DARK, page: Int = Color.WHITE) {
        assertEquals("$stage navigation", bottom, window.navigationBarColor)
        assertEquals("$stage status", page, window.statusBarColor)
        assertEquals("$stage page", page, (decor.background as ColorDrawable).color)
        assertEquals("$stage icons", icons, BakeBarIcons.of(window))
    }

    @Test
    fun aTabBarBeforeTheFirstPageLeavesTheWindowAlone() {
        ShadowRootWithModal.pageBackground = 0
        val tab = bar()
        root.onAfterNativeMutation()
        assertSame(tab, root.pinnedTabBar)
        assertEquals(Color.RED, window.statusBarColor)
        assertEquals(Color.BLUE, window.navigationBarColor)
        assertEquals(BakeBarIcons.WHITE, BakeBarIcons.of(window))
    }

    @Test
    fun theBottomFollowsTheBarThatShowsInThisCommit() {
        val home = bar()
        root.onAfterNativeMutation()
        assertSame(home, root.pinnedTabBar)
        assertEquals(root.height, home.bottom)
        assertEquals(lightTab, (home.background as ColorDrawable).color)
        checkBars("first bar", lightTab)

        home.visibility = View.GONE
        root.onAfterNativeMutation()
        checkBars("hidden", Color.WHITE)
        val inbox = bar().apply { setBackgroundColor(darkTab) }
        root.onAfterNativeMutation()
        checkBars("replacement", darkTab, View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
        inbox.visibility = View.GONE
        home.visibility = View.VISIBLE
        root.onAfterNativeMutation()
        checkBars("same commit", lightTab)
        root.host.removeChild(home.parent as ViewGroup, home)
        root.host.releaseViewResources(home)
        root.onAfterNativeMutation()
        checkBars("removed", Color.WHITE)
    }

    @Test
    fun theColorsAndIconsOfTheTwoBarsAreIndependent() {
        val tab = bar()
        ShadowRootWithModal.pageBackground = Color.BLACK
        root.onAfterNativeMutation()
        checkBars("dark page", lightTab, View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR, Color.BLACK)
        tab.setBackgroundColor(darkTab)
        root.onAfterNativeMutation()
        checkBars("both dark", darkTab, BakeBarIcons.WHITE, Color.BLACK)
        tab.setBackgroundColor(Color.TRANSPARENT)
        root.onAfterNativeMutation()
        checkBars("transparent", Color.BLACK, BakeBarIcons.WHITE, Color.BLACK)
    }

    @Test
    fun onlyABarOverTheBottomInsetCounts() {
        bar()
        root.windowSafeBottomPx = 0
        root.windowSafeRightPx = 63
        root.onAfterNativeMutation()
        checkBars("side navigation", Color.WHITE)
        root.windowSafeBottomPx = 63
        root.windowSafeRightPx = 0
        root.onAfterNativeMutation()
        checkBars("bottom navigation", lightTab)
        val below = FrameLayout(activity)
        root.pageScrollView.addView(below)
        root.setTabBarHostView(below)
        checkBars("on a page underneath", Color.WHITE)
        root.setTabBarHostView(null)
        checkBars("back", lightTab)
        root.ignoresSafeArea = true
        assertEquals(Color.TRANSPARENT, window.statusBarColor)
        assertEquals(Color.TRANSPARENT, window.navigationBarColor)
        root.ignoresSafeArea = false
        checkBars("between the system bars", lightTab)
    }

    @Test
    fun aPinnedTabMustStillMatchTheWindowEdgesExactly() {
        val tab = bar()
        root.onAfterNativeMutation()
        val w = root.width
        val h = root.height
        tab.layout(0, h - 100, w, h)
        assertEquals("exact edges", lightTab, root.bottomBarColor(Color.WHITE))
        tab.layout(0, h - 100, w, h + 1)
        assertEquals("one pixel below", Color.WHITE, root.bottomBarColor(Color.WHITE))
        tab.layout(-1, h - 100, w + 1, h)
        assertEquals("one pixel wider on each side", Color.WHITE, root.bottomBarColor(Color.WHITE))
    }

    @Test
    fun theKeyboardCoversTheTabBarUntilItCloses() {
        bar().setBackgroundColor(darkTab)
        root.onAfterNativeMutation()
        checkBars("before the keyboard", darkTab, View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
        root.imeBottomInsetPx = 400
        checkBars("keyboard open", Color.WHITE)
        root.imeBottomInsetPx = 0
        checkBars("keyboard closed", darkTab, View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
    }

    @Test
    fun aTranslucentBarShowsThePageUnderItOnce() {
        val tab = bar()
        tab.setBackgroundColor(Color.argb(128, 0, 0, 0))
        root.onAfterNativeMutation()
        checkBars("half black over white", Color.rgb(127, 127, 127), View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
        tab.alpha = 0.5f
        root.onAfterNativeMutation()
        checkBars("quarter black over white", Color.rgb(191, 191, 191))
    }

    @Test
    fun aModalKeepsItsTransparentBarsAndThePageIcons() {
        val content = root.host.createView(VIEW_KIND_VIEW)
        root.host.insertChild(root.pageScrollView, content, 0)
        val tab = bar()
        root.onAfterNativeMutation()
        ShadowRootWithModal.show(root, content)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        val modal = checkNotNull(root.modalState.dialog?.window)
        tab.setBackgroundColor(darkTab)
        root.onAfterNativeMutation()
        assertEquals(Color.TRANSPARENT, modal.statusBarColor)
        assertEquals(Color.TRANSPARENT, modal.navigationBarColor)
        assertEquals(BakeBarIcons.DARK, BakeBarIcons.of(modal))
    }

    @Test
    fun anEmbeddedCardCannotColorTheWindow() {
        root.syncsHostWindowChrome = false
        root.layout(24, 100, 224, 440)
        bar()
        root.onAfterNativeMutation()
        assertEquals(Color.RED, window.statusBarColor)
        assertEquals(Color.BLUE, window.navigationBarColor)
        assertEquals(BakeBarIcons.WHITE, BakeBarIcons.of(window))
    }
}
