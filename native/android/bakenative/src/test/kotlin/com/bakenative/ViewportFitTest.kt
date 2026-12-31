package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter
import java.io.File
import java.time.Duration

/** As MainActivity of a new app, and on Android 9 with the flags that did the same before Android 11. */
internal class BehindTheBarsActivity : Activity() {
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(android.R.style.Theme_DeviceDefault_NoActionBar)
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            window.decorView.systemUiVisibility =
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
    }
}

/**
 * `viewportFit` of bake.config.ts, from manifest.json to the place of the page. The window is 400 x 700 dp
 * (800 x 1400 px) and goes behind a status bar of 24 dp and a navigation bar of 48 dp, as the app's own
 * activity does.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "w400dp-h700dp-xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class ViewportFitTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val activity = Robolectric.buildActivity(BehindTheBarsActivity::class.java).setup().get()
    private val window = FrameLayout(activity)
    private lateinit var root: BakeNativeRootView
    private var bars = bars(top = 48, bottom = 96)

    @After
    fun tearDown() {
        root.destroy()
        NativeCalls.reset()
    }

    @Suppress("DEPRECATION")
    private fun bars(top: Int, bottom: Int, left: Int = 0): WindowInsets {
        val of = Rect(left, top, 0, bottom)
        if (Build.VERSION.SDK_INT >= 30) {
            return WindowInsets.Builder().setInsets(WindowInsets.Type.systemBars(), Insets.of(of)).build()
        }
        // Android 9 has no builder.
        return ReflectionHelpers.callConstructor(
            WindowInsets::class.java,
            ClassParameter.from(Rect::class.java, of),
            ClassParameter.from(Rect::class.java, null),
            ClassParameter.from(Rect::class.java, of),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(android.view.DisplayCutout::class.java, null),
        )
    }

    /** What a reader of the page sees: its box in the window (px), `env(safe-area-inset-*)` (dp) and its size (dp). */
    private data class Page(val box: List<Int>, val env: List<Float>, val size: Pair<Float, Float>)

    private fun page() = root.pageScrollView.let { page ->
        val at = IntArray(2).also { page.getLocationInWindow(it) }
        Page(
            listOf(at[0], at[1], at[0] + page.width, at[1] + page.height),
            root.effectiveInsetDpForTest.toList(),
            root.viewportDpForTest,
        )
    }

    private fun newRoot() {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        window.setOnApplyWindowInsetsListener { _, _ -> bars }
    }

    /** As `bake build` writes the bundle, with [key] in its manifest. */
    private fun load(key: String?) {
        val bundle = folder.newFolder()
        File(bundle, "app.hbc").writeBytes(ByteArray(1))
        File(bundle, "manifest.json").writeText(if (key == null) "{}" else """{"viewportFit":"$key"}""")
        root.loadBundle(bundle, 400f, 700f)
    }

    /** The page in each frame that was drawn. */
    private fun show(place: FrameLayout.LayoutParams = FrameLayout.LayoutParams(MATCH, MATCH)): List<Page> {
        val pictures = mutableListOf<Page>()
        window.addView(root, place)
        window.viewTreeObserver.addOnPreDrawListener { pictures.add(page()) }
        activity.setContentView(window)
        change(bars)
        return pictures
    }

    private fun change(next: WindowInsets) {
        bars = next
        window.dispatchApplyWindowInsets(next)
        window.requestLayout()
        shadowOf(activity.mainLooper).idleFor(Duration.ofMillis(100))
    }

    private fun appRoot(key: String?, host: Boolean? = null): Page {
        newRoot()
        root.isAppRoot = true
        if (host != null) root.ignoresSafeArea = host
        load(key)
        show()
        return page()
    }

    @Test
    fun onlyAnAppRootWithoutAValueOfItsHostReadsTheKey() {
        newRoot()
        val cover = """{"app":"shop","viewportFit":"cover"}"""
        assertEquals(true, viewportFitIgnoresSafeArea(cover, isAppRoot = true, setByHost = false))
        for (none in listOf(null, "", "{}", """{"viewportFit":"auto"}""", """{"viewportFit":true}""", """{"viewportFit":"cover"""")) {
            assertEquals("manifest $none", false, viewportFitIgnoresSafeArea(none, isAppRoot = true, setByHost = false))
        }
        assertEquals(
            "another object's key", false,
            viewportFitIgnoresSafeArea("""{"screens":{"viewportFit":"cover"}}""", isAppRoot = true, setByHost = false),
        )
        assertNull(viewportFitIgnoresSafeArea(cover, isAppRoot = false, setByHost = false))
        assertNull(viewportFitIgnoresSafeArea(cover, isAppRoot = true, setByHost = true))
    }

    @Test
    fun thePageOfAnAppThatCoversStartsAtTheTopOfTheScreen() = assertEquals(COVERS, appRoot("cover"))

    @Test
    fun withoutTheKeyThePageStaysBetweenTheBars() = assertEquals(BETWEEN_THE_BARS, appRoot(null))

    @Test
    fun theHostsOwnValueWins() {
        assertEquals("the host keeps it between the bars", BETWEEN_THE_BARS, appRoot("cover", host = false))
        root.destroy()
        window.removeAllViews()
        assertEquals("the host covers", COVERS, appRoot(null, host = true))
    }

    /** A card at (40, 0), 600 x 500 px, under the status bar: the app in it may say what it wants. */
    @Test
    fun aCardOfAnotherAppDoesNotMove() {
        val card = FrameLayout.LayoutParams(600, 500, Gravity.TOP or Gravity.LEFT).apply { leftMargin = 40 }
        val places = listOf(null, "cover").map { key ->
            window.removeAllViews()
            newRoot()
            load(key)
            show(card)
            page().also { root.destroy() }
        }
        assertEquals(listOf(40, 48, 640, 500), places[0].box)
        assertEquals(places[0], places[1])
    }

    /** The build does not know the bars, so the first screen is laid out without them. It must not be seen. */
    @Test
    fun theFirstPictureHasTheInsetsOfTheScreen() {
        newRoot()
        root.isAppRoot = true
        load("cover")
        val pictures = show()
        assertEquals(listOf(COVERS), pictures.distinct())
    }

    /** The phone is turned, then the user picks the bar with the thin line. */
    @Test
    fun envFollowsTheBarsWhileTheAppRuns() {
        appRoot("cover")
        change(bars(top = 0, bottom = 48, left = 60))
        assertEquals(COVERS.copy(env = listOf(0f, 0f, 24f, 30f)), page())
        change(bars(top = 48, bottom = 30))
        assertEquals(COVERS.copy(env = listOf(24f, 0f, 15f, 0f)), page())
    }

    /** `bake dev` empties the root and loads the next bundle into it. */
    @Test
    fun theNextBundleDecidesAgain() {
        appRoot("cover")
        root.resetForReload(root.nativeHandle)
        load(null)
        change(bars)
        assertEquals(BETWEEN_THE_BARS, page())
        root.resetForReload(root.nativeHandle)
        load("cover")
        change(bars)
        assertEquals(COVERS, page())
    }

    /** Below Android 15 the bars have a color of their own, and an opaque one would hide the page under them. */
    @Test
    @Suppress("DEPRECATION")
    fun theBarsShowThePageThatIsUnderThem() {
        val colors = { activity.window.run { listOf(statusBarColor, navigationBarColor) } }
        val hosts = listOf(Color.LTGRAY, Color.DKGRAY)
        activity.window.statusBarColor = hosts[0]
        activity.window.navigationBarColor = hosts[1]
        newRoot()
        root.isAppRoot = true
        root.syncsHostWindowChrome = true
        // As after a commit that painted the page.
        fun paint(color: Int) {
            NativeCalls.pageBackground = color
            root.syncSystemBarsToPageBackground()
        }
        load("cover")
        show()
        paint(Color.BLACK)
        assertEquals("the page covers", listOf(0, 0), colors())
        assertEquals("the icons follow the page", BakeBarIcons.WHITE, BakeBarIcons.of(activity.window))
        paint(Color.WHITE)
        assertEquals("another page color", listOf(0, 0), colors())
        assertEquals("the icons follow the page", BakeBarIcons.DARK, BakeBarIcons.of(activity.window))

        root.resetForReload(root.nativeHandle)
        load(null)
        assertEquals("the next bundle does not cover", listOf(Color.WHITE, Color.WHITE), colors())
        root.resetForReload(root.nativeHandle)
        load("cover")
        assertEquals("the next one covers again", listOf(0, 0), colors())
        root.ignoresSafeArea = false
        assertEquals("the host keeps it between the bars", listOf(Color.WHITE, Color.WHITE), colors())
        root.ignoresSafeArea = true
        assertEquals("the host covers", listOf(0, 0), colors())
        window.removeView(root)
        assertEquals("the host has its own colors again", hosts, colors())
    }

    private companion object {
        const val MATCH = FrameLayout.LayoutParams.MATCH_PARENT
        val COVERS = Page(listOf(0, 0, 800, 1400), listOf(24f, 0f, 48f, 0f), 400f to 700f)
        val BETWEEN_THE_BARS = Page(listOf(0, 48, 800, 1304), listOf(0f, 0f, 0f, 0f), 400f to 628f)
    }
}
