package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.view.View
import android.view.ViewParent
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A blur is made again inside the draw that shows it. If that draw orders another frame, an animation keeps one ordered at
 * every moment, so the main thread is never idle, and Android waits for that before it ends a screen that was closed above.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackdropBlurFrameTest {
    /** Stands in for the window: what gets here orders a frame. Android has one way with hardware drawing and one without. */
    private class Window(context: Context) : FrameLayout(context) {
        var ordered = 0

        override fun onDescendantInvalidated(child: View, target: View) {
            ordered++
            super.onDescendantInvalidated(child, target)
        }

        @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
        override fun invalidateChildInParent(location: IntArray?, dirty: Rect?): ViewParent? {
            ordered++
            return super.invalidateChildInParent(location, dirty)
        }
    }

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val window = Window(activity)
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }.also {
        it.devState.backdropBlurFn = { _, _, _, _ -> }
        window.addView(it)
        activity.setContentView(window)
        window.layout(0, 0, SIZE, SIZE)
        it.layout(0, 0, SIZE, SIZE)
        it.pageScrollView.applyFrame(0, 0, SIZE, SIZE)
    }
    private val page = box(Color.RED).also(root.pageScrollView::addView)

    private fun box(argb: Int) = BakeView(activity).apply {
        paint(argb)
        applyFrame(0, 0, SIZE, SIZE)
    }

    private fun BakeView.paint(argb: Int) = applyVisual(argb, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)

    private fun glass() = box(0x1AFFFFFF).apply {
        setBackdropBlurRadius(4f)
        root.host.backdropBlurViews.add(this)
    }

    /** Draws the root as a frame does, and returns how many times that ordered another one. */
    private fun ordersWhileDrawing(): Int {
        window.ordered = 0
        root.draw(Canvas(Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)))
        return window.ordered
    }

    private fun BakeView.blurred() = checkNotNull(backdropBlur?.bitmap).getPixel(SIZE / 2, SIZE / 2)

    @Test
    fun aDrawThatMakesTheBlurAgainOrdersNoFrame() {
        val glass = glass().also(root.pageScrollView::addView)
        ordersWhileDrawing()
        for (color in listOf(Color.BLUE, Color.GREEN, Color.RED)) {
            page.paint(color)
            // What each frame of an animation does.
            root.invalidateBackdropBlurs()
            assertEquals("frames ordered by the draw", 0, ordersWhileDrawing())
            assertEquals("the same draw has the new blur", color, glass.blurred())
        }
    }

    /** The count above sees an order from inside the page. */
    @Test
    fun aChangeOfThePageOrdersAFrame() {
        val glass = glass().also(root.pageScrollView::addView)
        ordersWhileDrawing()
        window.ordered = 0
        glass.invalidate()
        assertTrue("ordered", window.ordered > 0)
    }

    /** A blur beside the root can have been drawn before the root made it again, so it needs that frame. */
    @Test
    fun aBlurOutsideTheRootStillOrdersAFrame() {
        val glass = glass().also(window::addView)
        glass.applyFrame(0, 0, SIZE, SIZE)
        window.draw(Canvas(Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)))
        page.paint(Color.BLUE)
        root.invalidateBackdropBlurs()
        assertTrue("ordered", ordersWhileDrawing() > 0)
        assertEquals(Color.BLUE, glass.blurred())
    }

    private companion object {
        const val SIZE = 120
    }
}
