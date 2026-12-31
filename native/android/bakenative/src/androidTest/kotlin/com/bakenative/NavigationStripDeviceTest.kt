package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/**
 * The strip under the three navigation buttons from Android 15 on. Android draws it with the color of the window and lets
 * the page shine through. A page that colors the window must give the strip that Android itself draws for a window of
 * that color. So each test first measures Android alone. The device needs a navigation bar with buttons.
 */
class NavigationStripDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var parent: FrameLayout

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    /** What scrolls under the bar: red on the left, blue on the right. */
    @Before fun openAWindowWithTwoColorsUnderTheBar() {
        assumeTrue("before Android 15 the strip has the color that is set", Build.VERSION.SDK_INT >= 35)
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            activity.window.isNavigationBarContrastEnforced = true
            parent = FrameLayout(activity)
            val halves = LinearLayout(activity)
            for (color in listOf(Color.RED, Color.BLUE)) {
                val half = View(activity).apply { setBackgroundColor(color) }
                halves.addView(half, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f))
            }
            parent.addView(halves)
            activity.setContentView(parent)
        }
    }

    @After fun finish() {
        if (::activity.isInitialized) main { activity.finish() }
    }

    /** A pixel of the strip over red and one over blue, above the buttons. */
    private fun strip(): String {
        SystemClock.sleep(500)
        instrumentation.waitForIdleSync()
        var bar = 0
        main { bar = activity.window.decorView.rootWindowInsets.getInsets(WindowInsets.Type.navigationBars()).bottom }
        assertTrue("SETUP: a navigation bar at the bottom, $bar px high", bar >= 20)
        val screen = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        val y = screen.height - bar + bar / 10
        return listOf(screen.width / 4, screen.width * 3 / 4).joinToString { "%08x".format(screen.getPixel(it, y)) }
    }

    private fun stripOfAndroid(color: Int): String {
        main { activity.window.setBackgroundDrawable(ColorDrawable(color)) }
        return strip()
    }

    private fun pagesHaveTheStripOfAndroid(host: Int, other: Int) {
        val android = mapOf(other to stripOfAndroid(other), host to stripOfAndroid(host))
        assertNotEquals("SETUP: the strip has the color of the window", android[host], android[other])
        for ((color, seen) in android) {
            val (left, right) = seen.split(", ")
            assertNotEquals("SETUP: the page shines through the strip of ${name(color)}", left, right)
            assertTrue("SETUP: there is a strip of ${name(color)}: $seen", left != "ffff0000" && right != "ff0000ff")
        }
        lateinit var root: BakeNativeRootView
        main {
            root = try {
                BakeNativeRootView.skipNativeInitForTest = true
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            root.syncsHostWindowChrome = true
            val density = activity.resources.displayMetrics.density
            val size = FrameLayout.LayoutParams((280 * density).toInt(), (160 * density).toInt())
            size.leftMargin = (24 * density).toInt()
            size.topMargin = (120 * density).toInt()
            parent.addView(root, size)
        }
        val expected = mutableListOf<String>()
        val seen = mutableListOf<String>()
        fun compare(case: String, color: Int) {
            expected += "$case: ${android[color]}"
            seen += "$case: ${strip()}"
        }
        for (behindTheBars in listOf(false, true)) for (page in listOf(other, host)) {
            main {
                root.ignoresSafeArea = behindTheBars
                root.syncSystemBarsToPageBackground(page)
            }
            compare("a ${name(page)} page, behind the bars: $behindTheBars", page)
        }
        main {
            root.syncSystemBarsToPageBackground(other)
            root.syncsHostWindowChrome = false
        }
        compare("the ${name(host)} host again", host)
        main(root::destroy)
        assertEquals(expected.joinToString("\n"), seen.joinToString("\n"))
    }

    private fun name(color: Int) = if (color == Color.WHITE) "white" else "dark"

    @Test fun inALightWindow() = pagesHaveTheStripOfAndroid(host = Color.WHITE, other = DARK)

    @Test fun inADarkWindow() = pagesHaveTheStripOfAndroid(host = DARK, other = Color.WHITE)

    private companion object {
        val DARK = Color.parseColor("#101014")
    }
}
