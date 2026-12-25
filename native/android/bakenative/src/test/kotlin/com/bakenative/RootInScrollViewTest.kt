package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter
import java.time.Duration

/** [PlainActivity] for Android 9 too: a window without an action bar, laid out behind the system bars. */
internal class EdgeToEdgeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(android.R.style.Theme_DeviceDefault_NoActionBar)
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 30) return window.setDecorFitsSystemWindows(false)
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }
}

/**
 * A page in the native scroll view of the app. One that is taller than the window ends below it, as a sheet does,
 * and still must not change where the finger stops.
 *
 * The window is 800 x 1400 px (400 x 700 dp) with a status bar of 48 px and a navigation bar of 96 px.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "w400dp-h700dp-xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class RootInScrollViewTest {
    private val controller = Robolectric.buildActivity(EdgeToEdgeActivity::class.java).setup()
    private val activity = controller.get()
    private val looper = shadowOf(activity.mainLooper)
    private val scroll = ScrollView(activity)
    private lateinit var root: BakeNativeRootView

    private fun bars(): WindowInsets {
        if (Build.VERSION.SDK_INT >= 30) {
            return WindowInsets.Builder()
                .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, 48, 0, 0))
                .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 96))
                .build()
        }
        // Android 9 has no builder.
        val bars = Rect(0, 48, 0, 96)
        return ReflectionHelpers.callConstructor(
            WindowInsets::class.java,
            ClassParameter.from(Rect::class.java, bars),
            ClassParameter.from(Rect::class.java, null),
            ClassParameter.from(Rect::class.java, bars),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(Boolean::class.javaPrimitiveType, false),
            ClassParameter.from(android.view.DisplayCutout::class.java, null),
        )
    }

    /** A root of [height] px between native views of [above] and [below] px. Its page starts with [pageDp]. */
    private fun show(above: Int, height: Int, below: Int, pageDp: Float) {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        for ((view, px) in listOf(View(activity) to above, root to height, View(activity) to below)) {
            column.addView(view, LinearLayout.LayoutParams(MATCH_PARENT, px))
        }
        scroll.addView(column)
        val stage = FrameLayout(activity)
        stage.setOnApplyWindowInsetsListener { _, _ -> bars() }
        stage.addView(scroll, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        activity.setContentView(stage)
        stage.dispatchApplyWindowInsets(bars())
        frames(REST_FRAMES)
        assertEquals("height of the window", 1400, root.rootView.height)
        assertEquals("place of the root", above, placeOfRoot())
        assertEquals("the page at the start", 400f to pageDp, root.viewportDpForTest)
        NativeCalls.take()
    }

    private fun placeOfRoot() = IntArray(2).also { root.getLocationInWindow(it) }[1]

    private fun frames(count: Int) = repeat(count) { looper.idleFor(FRAME) }

    /** Scrolls in steps of at most 50 px, one a frame, until the root is at [top]. Then it rests. */
    private fun stopAt(top: Int): List<String> {
        while (placeOfRoot() != top) {
            val before = placeOfRoot()
            scroll.scrollBy(0, (before - top).coerceIn(-50, 50))
            check(placeOfRoot() != before) { "the scroll view cannot bring the root to $top" }
            // Here the draw after a step of a scroll was seen to be missing in some frames.
            ReflectionHelpers.callInstanceMethod<Any?>(scroll.rootView.parent, "invalidate")
            frames(1)
            assertEquals("while it scrolls to $top, at ${placeOfRoot()}", emptyList<String>(), NativeCalls.take())
        }
        frames(REST_FRAMES)
        return NativeCalls.take()
    }

    private fun quietStops(pageDp: Float, vararg tops: Int) {
        for (top in tops) {
            assertEquals("stops at $top", emptyList<String>(), stopAt(top))
            assertEquals("the page at $top", 400f to pageDp, root.viewportDpForTest)
        }
    }

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    private fun once(pageDp: Float): List<String> {
        val size = "400.0 x $pageDp"
        return listOf("commit $size", "resize $size", "safeArea $size")
    }

    @Test
    fun aTallPageKeepsItsSpaceAtEveryStopFromTheTopToTheEnd() {
        show(above = 0, height = 2800, below = 0, pageDp = 1328f)
        quietStops(1328f, -200, -700, -1100, -1400, -700, 0)
    }

    @Test
    fun aTallPageBelowANativeHeaderKeepsItsSpaceAtEveryStop() {
        show(above = 400, height = 2800, below = 0, pageDp = 1352f)
        quietStops(1352f, 200, -200, -700, -1400, -700, 400)
    }

    /** The space goes back only where the end of the page has left the bar. */
    @Test
    fun aTallPageGivesItsSpaceBackOnceWhenItsEndIsAboveTheBar() {
        show(above = 0, height = 2800, below = 1400, pageDp = 1328f)
        // At -1450 the bar still covers 46 px of the page.
        quietStops(1328f, -700, -1400, -1450)
        assertEquals("the end is above the bar", once(1376f), stopAt(-1600))
        quietStops(1376f, -2000)
    }

    /** Native content comes first, so the page starts below the window. */
    @Test
    fun aTallPageThatStartsBelowTheWindowKeepsItsPageAtEveryStop() {
        show(above = 1600, height = 2800, below = 1400, pageDp = 1400f)
        quietStops(1400f, 900, 200, -700)
    }

    /** One pixel more than a sheet: every stop leaves its end below the window. */
    @Test
    fun aPageOnePixelTallerThanTheWindowKeepsItsPageAtEveryStop() {
        show(above = 1600, height = 1401, below = 2800, pageDp = 700.5f)
        quietStops(700.5f, 900, 500, 200, 1)
    }

    /** A known limit: nothing tells a page of exactly this height from a sheet. It costs one layout in all. */
    @Test
    fun aPageExactlyAsTallAsTheWindowIsLaidOutOnceAtItsFirstStop() {
        show(above = 1600, height = 1400, below = 2800, pageDp = 700f)
        assertEquals("the first stop", once(652f), stopAt(900))
        quietStops(652f, 500, 200)
    }

    /** The control: a card shorter than the window is scrolled content, wherever it stops under the bar. */
    @Test
    fun aShortCardKeepsWhatItHasHalfUnderTheBar() {
        show(above = 1500, height = 400, below = 2000, pageDp = 200f)
        quietStops(200f, 1150, 950, 600, 950, 1150)
    }

    @Test
    fun aShortCardThatStartsHalfUnderTheBarKeepsItsSpaceThere() {
        show(above = 950, height = 400, below = 2000, pageDp = 177f)
        quietStops(177f, 930)
        assertEquals("clear of the bar", once(200f), stopAt(700))
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)

        /** Two frames at the same place are rest; the rest is applied in one more, and one shows a repeat. */
        const val REST_FRAMES = 5
    }
}
