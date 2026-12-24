package com.bakenative

import android.app.Activity
import android.graphics.Rect
import android.view.DisplayCutout
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

/**
 * The bottom bar on Android 9 and 10, through the window's real top view: it keeps the stable insets for itself, so none of
 * them reaches a page. The numbers are from an Android 9 emulator: a window of 2400 px, a bar of 126, a keyboard of 867.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
@Suppress("DEPRECATION")
class BakeSafeAreaBelow30Test {
    private companion object {
        const val BEHIND_THE_BARS = View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
    }

    private class Row(val name: String, val reached: Int, val system: Int, val stable: Int, val bar: Int)

    /** adjustNothing and adjustPan leave the keyboard out of the system inset, so for them open is the same as closed. */
    private val rows = listOf(
        Row("closed", 126, 126, 126, 126),
        Row("closed, a parent took 100", 26, 126, 126, 26),
        Row("closed, a parent took the bar", 0, 126, 126, 0),
        Row("open with adjustResize", 867, 867, 126, 126),
        Row("open, a parent took 100", 767, 867, 126, 26),
        Row("open, a parent took 126", 741, 867, 126, 0),
        Row("open, a parent took all", 0, 867, 126, 0),
        Row("hidden bar, closed", 0, 0, 126, 0),
        // A named limit: the bar's height, only while the keyboard is open.
        Row("hidden bar, open", 867, 867, 126, 126),
        Row("landscape, the bar at the side", 0, 0, 0, 0),
        Row("landscape, open", 560, 560, 0, 0),
        Row("the window has no insets", 126, 0, 0, 126),
    )

    @Test
    fun theBarIsWhatIsLeftWithoutTheKeyboard() {
        for (row in rows) assertEquals(row.name, row.bar, barBottomBelow30(row.reached, row.system, row.stable))
    }

    private fun activity(theme: Int): Activity {
        val controller = Robolectric.buildActivity(Activity::class.java)
        controller.get().setTheme(theme)
        return controller.setup().get().also { it.window.decorView.systemUiVisibility = BEHIND_THE_BARS }
    }

    private fun root(activity: Activity): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    /** As the view root does it: the window has them first, then its views. */
    private fun pass(decor: View, insets: WindowInsets) {
        tellWindow(decor, insets)
        // The view root collects the flags of all views in a traversal, which does not run here.
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(decor, "mAttachInfo"), "mSystemUiVisibility", BEHIND_THE_BARS)
        decor.dispatchApplyWindowInsets(insets)
        decor.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(2400, View.MeasureSpec.EXACTLY))
        decor.layout(0, 0, 1080, 2400)
    }

    @Test
    fun aPageBehindTheBarKeepsToItWithAndWithoutAnActionBar() {
        for ((theme, hasBar) in listOf(android.R.style.Theme_Material_Light_DarkActionBar to true, android.R.style.Theme_Material_Light_NoActionBar to false)) {
            val activity = activity(theme)
            var used = 0
            var stable = -1
            val root = root(activity)
            val parent = object : FrameLayout(activity) {
                override fun dispatchApplyWindowInsets(insets: WindowInsets): WindowInsets {
                    stable = insets.stableInsetBottom
                    return insets.run {
                        super.dispatchApplyWindowInsets(
                            replaceSystemWindowInsets(systemWindowInsetLeft, systemWindowInsetTop, systemWindowInsetRight, maxOf(0, systemWindowInsetBottom - used)),
                        )
                    }
                }
            }
            parent.addView(root)
            activity.setContentView(parent)
            if (hasBar) assertNotNull(activity.actionBar) else assertNull(activity.actionBar)
            for (took in listOf(0, 100, 126, 867)) {
                used = took
                for (row in rows.filter { it.system > 0 && it.reached == maxOf(0, it.system - took) }) {
                    // Something else first, so that no value is left from the row before.
                    pass(activity.window.decorView, insetsBelow30(Rect(0, 63, 0, 0), Rect(0, 63, 0, row.stable)))
                    pass(activity.window.decorView, insetsBelow30(Rect(0, 63, 0, row.system), Rect(0, 63, 0, row.stable)))
                    assertEquals("action bar $hasBar, ${row.name}: nothing stable reaches a view", 0, stable)
                    assertEquals("action bar $hasBar, ${row.name}", row.bar, root.windowSafeBottomPx)
                }
            }
            root.destroy()
        }
    }

    /** The keyboard goes first, then the part below the card. */
    @Test
    fun aMountedRootGetsThePartOfTheBarThatIsOverIt() {
        val activity = activity(android.R.style.Theme_Material_Light_NoActionBar)
        val decor = activity.window.decorView
        val window = FrameLayout(activity)
        val card = FrameLayout(activity)
        window.addView(card)
        activity.setContentView(window)
        val root = root(activity)
        root.mount(card) { _, _, _ -> }
        for ((space, bar) in listOf(0 to 126, 20 to 106, 200 to 0)) {
            card.layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 2400 - space)
            for (system in listOf(126, 867, 126)) {
                pass(decor, insetsBelow30(Rect(0, 63, 0, system), Rect(0, 63, 0, 126)))
                assertEquals("$space px below the card, system inset $system", bar, root.windowSafeBottomPx)
            }
        }
        root.destroy()
    }

    @Test
    fun aCutoutThatIsLargerThanTheBarCounts() {
        val cutout = DisplayCutout(Rect(0, 0, 0, 200), listOf(Rect(0, 2200, 90, 2400)))
        for (system in listOf(126, 867)) {
            val window = insetsBelow30(Rect(0, 0, 0, system), Rect(0, 0, 0, 126), cutout)
            assertEquals("system inset $system", 200, extractSafeAreaInsetsPx(window, window)[2])
        }
        val none = insetsBelow30(Rect(0, 0, 0, 126), Rect(), cutout)
        assertEquals("the window has no insets", 200, extractSafeAreaInsetsPx(none, null)[2])
    }

    /** A dialog and the page behind it pass their own window's insets: two windows can differ. */
    @Test
    fun aDialogKeepsToTheBarOfItsOwnWindow() {
        val dialog = insetsBelow30(Rect(0, 63, 0, 867), Rect(0, 63, 0, 126))
        val reached = dialog.consumeStableInsets()
        assertEquals("nothing stable reaches a view", 0, reached.stableInsetBottom)
        assertEquals(126, extractSafeAreaInsetsPx(reached, dialog)[2])
    }
}
