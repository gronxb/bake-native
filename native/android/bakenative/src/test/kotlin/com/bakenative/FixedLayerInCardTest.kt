package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.Rect
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A dark `position: fixed; inset: 0` layer in a 400 × 960 window with a 120 px bar above the content. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FixedLayerInCardTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val decor = activity.window.decorView as ViewGroup
    private val page = FrameLayout(activity).also(activity::setContentView)
    private var outsideTaps = 0

    /** The app's own button at the top of its content, above every card below. */
    private val button = View(activity).apply { setOnClickListener { outsideTaps++ } }

    init {
        decor.layout(0, 0, 400, 960)
        activity.findViewById<View>(android.R.id.content).layout(0, 120, 400, 960)
        page.layout(0, 0, 400, 840)
        page.addView(button)
        button.layout(0, 0, 400, 80)
    }

    private fun rootWithDarkLayer(l: Int, t: Int, r: Int, b: Int): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        page.addView(root)
        root.layout(l, t, r, b)
        root.pageScrollView.layout(0, 0, r - l, b - t)
        val layer = BakeView(activity)
        layer.applyVisual(Color.argb(128, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        root.pageScrollView.addView(layer)
        layer.layout(0, 0, r - l, b - t)
        BakeStickyHelper.setSticky(layer, BakeStickyConstraint(16, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f))
        root.syncDecorOuterScrim()
        return root
    }

    private fun tapButton() {
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(0L, 0L, action, 200f, 160f, 0)
            decor.dispatchTouchEvent(event)
            event.recycle()
        }
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
    }

    private fun assertStaysInside(what: String, root: BakeNativeRootView) {
        assertNull("$what: nothing is drawn over the window", root.decorOuterScrimView)
        tapButton()
        assertEquals("$what: a tap outside reaches the app's own view", 1, outsideTaps)
    }

    @Test
    fun anOffsetCardLeavesTheRestOfTheWindowAlone() =
        assertStaysInside("offset card", rootWithDarkLayer(24, 100, 324, 340))

    @Test
    fun aFullWidthCardLeavesTheRestOfTheWindowAlone() =
        assertStaysInside("full-width card", rootWithDarkLayer(0, 100, 400, 340))

    @Test
    fun aCardDownToTheBottomLeavesTheRestOfTheWindowAlone() =
        assertStaysInside("card below the app's own bar", rootWithDarkLayer(0, 80, 400, 840))

    @Test
    fun aRootThatFillsTheContentStillDimsTheBar() {
        val outer = rootWithDarkLayer(0, 0, 400, 840).decorOuterScrimView
        assertNotNull("the bar above the page is dimmed", outer)
        val hole = outer!!.cutoutRect
        assertEquals(listOf(0, 120, 400, 960), listOf(hole.left, hole.top, hole.right, hole.bottom))
        assertTrue(outer.parent === decor)
    }

    /** adjustResize ends the page at the keyboard. Below API 30 the keyboard is part of the system inset. */
    @Test
    @Config(sdk = [28, 29])
    fun aPageThatEndsAtTheKeyboardStillDimsTheBarBelowApi30() {
        tellWindow(decor, insetsBelow30(Rect(0, 0, 0, 400), Rect(0, 0, 0, 40)))
        assertNotNull("page above the keyboard", rootWithDarkLayer(0, 0, 400, 440).decorOuterScrimView)
    }

    @Test
    @Config(sdk = [28, 29])
    fun aCardUnderTheKeyboardStaysACardBelowApi30() {
        tellWindow(decor, insetsBelow30(Rect(0, 0, 0, 400), Rect(0, 0, 0, 40)))
        assertNull("ends between the keyboard's top and the bar", rootWithDarkLayer(0, 0, 400, 600).decorOuterScrimView)
    }

    @Test
    fun aRootThatShrinksToACardTakesTheDimmingAway() {
        val root = rootWithDarkLayer(0, 0, 400, 840)
        assertNotNull(root.decorOuterScrimView)
        root.layout(24, 100, 324, 340)
        root.pageScrollView.layout(0, 0, 300, 240)
        root.pageScrollView.getChildAt(root.pageScrollView.childCount - 1).layout(0, 0, 300, 240)
        root.syncDecorOuterScrim()
        assertStaysInside("root that became a card", root)
    }
}
