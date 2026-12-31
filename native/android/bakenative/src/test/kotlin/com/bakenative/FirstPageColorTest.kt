package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Android may draw the window before its first page loads. A viewport alone is not a page. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "night", shadows = [ShadowRootWithFirstScreen::class], instrumentedPackages = ["com.bakenative"])
@Suppress("DEPRECATION")
class FirstPageColorTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = activity.window
    private val dark = Color.rgb(10, 10, 10)
    private var launch = Color.rgb(18, 20, 22)
    private lateinit var root: BakeNativeRootView

    @Before
    fun setUp() {
        activity.actionBar?.hide()
        window.decorView.background = ColorDrawable(launch)
        window.statusBarColor = Color.DKGRAY
        window.navigationBarColor = Color.BLACK
        ShadowRootWithModal.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.holdHydration = true
        root.syncEnvironmentFromContext()
    }

    @After
    fun tearDown() {
        ShadowRootWithFirstScreen.createViews = null
        ShadowRootWithModal.reset()
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
    }

    private fun color(view: View) = view.background?.let { (it as ColorDrawable).color } ?: Color.TRANSPARENT

    private fun colors(stage: String, page: Int? = null, ownsWindow: Boolean = true) {
        val chrome = if (ownsWindow) page else null
        assertEquals("$stage root", page ?: Color.TRANSPARENT, color(root))
        assertEquals("$stage scroller", page ?: Color.TRANSPARENT, color(root.pageScrollView))
        assertEquals("$stage window", chrome ?: launch, color(window.decorView))
        assertEquals("$stage status bar", chrome ?: Color.DKGRAY, window.statusBarColor)
        assertEquals("$stage navigation bar", chrome ?: Color.BLACK, window.navigationBarColor)
    }

    private fun attach() {
        root.isAppRoot = true
        root.syncsHostWindowChrome = true
        activity.setContentView(root)
    }

    private fun draw() {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        assertTrue("setup: laid out in the window", root.isAttachedToWindow && root.width > 0 && root.height > 0)
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(bitmap))
        bitmap.recycle()
    }

    private fun load(color: Int) {
        ShadowRootWithFirstScreen.createViews = { ShadowRootWithModal.pageBackground = color }
        root.loadBundle(ByteArray(1), ByteArray(1), 320f, 480f)
    }

    @Test
    fun aDrawBeforeTheBundleLeavesAllLaunchColorsAlone() {
        attach()
        draw()
        colors("waiting")
        load(dark)
        draw()
        colors("first page", dark)
    }

    @Test
    fun aLightWindowOnADarkPhoneShowsThroughTheEmptyRoot() {
        launch = Color.rgb(252, 252, 252)
        window.decorView.background = ColorDrawable(launch)
        attach()
        draw()
        colors("light host")
        load(dark)
        draw()
        colors("first page", dark)
    }

    @Test
    fun theFirstDrawCanAlreadyHaveThePage() {
        attach()
        colors("before the synchronous load")
        load(dark)
        draw()
        colors("immediate", dark)
    }

    @Test
    fun aPageWithoutStylesStillUsesTheWhiteCanvas() {
        attach()
        load(Color.WHITE)
        draw()
        colors("unstyled", Color.WHITE)
    }

    @Test
    fun aReloadKeepsThePreviousPageColorUntilItsReplacement() {
        attach()
        load(dark)
        draw()
        colors("old page", dark)
        root.resetForReload(root.nativeHandle)
        ShadowRootWithModal.pageBackground = 0
        root.syncSystemBarsToPageBackground()
        draw()
        colors("between bundles", dark)
        load(Color.WHITE)
        draw()
        colors("replacement", Color.WHITE)
    }

    @Test
    fun aSmallOffsetRootNeverChangesTheHostWindow() {
        val card = FrameLayout(activity)
        card.addView(root, FrameLayout.LayoutParams(160, 120).apply { leftMargin = 32; topMargin = 80 })
        activity.setContentView(card)
        draw()
        assertTrue(root.left > 0 && root.top > 0 && root.right < card.width && root.bottom < card.height)
        colors("empty card", ownsWindow = false)
        load(dark)
        draw()
        colors("painted card", dark, ownsWindow = false)
    }
}
