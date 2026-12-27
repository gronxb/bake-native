package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OpacityOverflowTest {
    private class Swatch(opacity: Float) : BakeView(RuntimeEnvironment.getApplication()) {
        private val pixels = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
        private val canvas = Canvas(pixels)

        init {
            applyFrame(0, 0, 40, 40)
            applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, opacity, false, 0f, 0, 0)
        }

        fun assertRedraw(expectedAlpha: Int) {
            pixels.eraseColor(Color.WHITE)
            draw(canvas)
            val firstPixel = pixels.getPixel(20, 20)
            // Hardware View.draw clears its drawing alpha after recording. The next recording
            // precedes setDisplayListProperties and may have no intervening motion tick.
            onSetAlpha(255)
            pixels.eraseColor(Color.WHITE)
            draw(canvas)
            assertEquals(expectedAlpha, groupAlpha)
            assertEquals(firstPixel, pixels.getPixel(20, 20))
        }
    }

    @Test
    fun aSoftwareCaptureStillOmitsZeroOpacityAndSuppressedContent() {
        val box = Swatch(0f)
        val pixels = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(pixels)
        pixels.eraseColor(Color.WHITE)
        box.draw(canvas)
        assertEquals("hidden by opacity", Color.WHITE, pixels.getPixel(20, 20))
        box.alpha = 1f
        BackdropCaptureSuppression.withHidden(setOf(box)) { box.draw(canvas) }
        assertEquals("hidden only during capture", Color.WHITE, pixels.getPixel(20, 20))
        box.draw(canvas)
        assertEquals("visible after capture", Color.RED, pixels.getPixel(20, 20))
    }

    @Test
    fun displayListRedrawKeepsStaticHalfOpacity() {
        Swatch(0.5f).assertRedraw(127)
    }

    @Test
    fun anEqualOpacityOrdersNoRedraw() {
        var redraws = 0
        val box = object : BakeView(RuntimeEnvironment.getApplication()) {
            override fun invalidate() {
                redraws++
                super.invalidate()
            }
        }
        box.applyFrame(0, 0, 40, 40)
        redraws = 0
        box.alpha = 0.5f
        assertTrue("a new opacity orders a redraw", redraws > 0)
        redraws = 0
        box.alpha = 0.5f
        assertEquals("redraws for the same opacity", 0, redraws)
    }

    @Test
    fun displayListRedrawKeepsTheLastMotionSampleAfterReveal() {
        val box = Swatch(0f)
        box.alpha = 0.5f
        box.assertRedraw(127)
        box.alpha = 0.2f
        box.assertRedraw(51)
        box.alpha = 0.5f
        box.assertRedraw(127)
        box.alpha = 1f
        box.assertRedraw(255)
    }

    @Test
    fun translucentGroupBlendsOnceAcrossItsVisibleOverflow() {
        val context = RuntimeEnvironment.getApplication()
        val root = BakeView(context)
        val group = BakeView(context)
        val child = View(context).apply { setBackgroundColor(Color.BLUE) }
        root.addView(group)
        group.addView(child)
        root.applyFrame(0, 0, 80, 80)
        group.applyFrame(10, 10, 50, 40)
        child.layout(0, 20, 40, 50)
        val pixels = Bitmap.createBitmap(80, 80, Bitmap.Config.ARGB_8888)
        for (clip in listOf(false, true, false)) {
            group.applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, clip, 0f, 0, 0)
            pixels.eraseColor(Color.WHITE)
            root.draw(Canvas(pixels))
            val overlap = pixels.getPixel(20, 35)
            assertEquals(Color.red(overlap), Color.green(overlap))
            assertEquals(128f, Color.green(overlap).toFloat(), 1f)
            assertEquals(255, Color.blue(overlap))
            assertEquals(if (clip) Color.WHITE else overlap, pixels.getPixel(20, 45))
        }
    }

    @Test
    fun groupBecomesOpaqueAgainWhenAFadeEndsAtFullTransitionAlpha() {
        val context = RuntimeEnvironment.getApplication()
        val root = BakeView(context)
        val group = BakeView(context)
        root.addView(group)
        root.applyFrame(0, 0, 80, 80)
        group.applyFrame(10, 10, 50, 40)
        group.applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f, 0, 0)
        val pixels = Bitmap.createBitmap(80, 80, Bitmap.Config.ARGB_8888)

        // A Fade (zoom's enter) starts at transitionAlpha 0, and View reports it to onSetAlpha.
        group.transitionAlpha = 0f
        root.draw(Canvas(pixels))
        // It ends with setTransitionAlpha(1). On device the RenderNode path then records the group with
        // draw(Canvas) alone, and View never reports 255 to onSetAlpha again.
        group.transitionAlpha = 1f
        pixels.eraseColor(Color.WHITE)
        group.draw(Canvas(pixels))
        assertEquals(Color.RED, pixels.getPixel(5, 5))
    }

    @Test
    fun zeroOpacityOverflowVisibleStaysHiddenAcrossRelayout() {
        val context = RuntimeEnvironment.getApplication()
        val root = BakeView(context)
        val group = BakeView(context)
        val child = View(context).apply { setBackgroundColor(Color.BLUE) }
        root.addView(group)
        group.addView(child)
        root.applyFrame(0, 0, 80, 80)
        group.applyFrame(10, 10, 50, 40)
        child.layout(0, 0, 40, 30)

        // Start visible, fade to 0 with overflow: visible, then relayout.
        group.applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, false, 0f, 0, 0)
        group.applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, 0f, false, 0f, 0, 0)
        group.applyFrame(12, 14, 56, 48)
        child.layout(0, 0, 44, 34)

        val pixels = Bitmap.createBitmap(80, 80, Bitmap.Config.ARGB_8888)
        pixels.eraseColor(Color.WHITE)
        root.draw(Canvas(pixels))
        assertEquals(Color.WHITE, pixels.getPixel(20, 25))
    }

    @Test
    fun opacityTransitionsAcrossZeroHalfAndOpaqueNeverFlashOpaqueOrLeaveStaleGroupAlpha() {
        val context = RuntimeEnvironment.getApplication()
        val root = BakeView(context)
        val box = BakeView(context)
        root.addView(box)
        root.applyFrame(0, 0, 80, 80)
        box.applyFrame(10, 10, 50, 50)
        val pixels = Bitmap.createBitmap(80, 80, Bitmap.Config.ARGB_8888)

        fun renderAndReadGreen(opacity: Float): Int {
            box.applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, opacity, false, 0f, 0, 0)
            pixels.eraseColor(Color.WHITE)
            root.draw(Canvas(pixels))
            return Color.green(pixels.getPixel(25, 25))
        }

        // 0 -> 0.5 -> 0.2 -> 0 -> 0.5: every semi-transparent frame blends over white, never solid red (g == 0).
        assertEquals(255, renderAndReadGreen(0f))
        assertEquals(255, box.groupAlpha)

        val gHalf1 = renderAndReadGreen(0.5f)
        assertEquals(128f, gHalf1.toFloat(), 2f)
        assertEquals(127, box.groupAlpha)

        val gLow = renderAndReadGreen(0.2f)
        assertEquals(204f, gLow.toFloat(), 2f)
        assertEquals(51, box.groupAlpha)

        assertEquals(255, renderAndReadGreen(0f))
        assertEquals(255, box.groupAlpha)

        val gHalf2 = renderAndReadGreen(0.5f)
        assertEquals(128f, gHalf2.toFloat(), 2f)
        assertEquals(127, box.groupAlpha)

        // 0.5 -> 1.0 must reset groupAlpha to 255 and paint solid red (g == 0) immediately.
        val gOpaque = renderAndReadGreen(1.0f)
        assertEquals(0, gOpaque)
        assertEquals(255, box.groupAlpha)

        // 1.0 -> 0.5 must immediately blend back to 50% without flashing opaque.
        val gHalf3 = renderAndReadGreen(0.5f)
        assertEquals(128f, gHalf3.toFloat(), 2f)
        assertEquals(127, box.groupAlpha)

        // Detach (display: none) and reattach at 0.5 must paint 50% on its very first frame.
        root.removeView(box)
        box.applyVisual(Color.RED, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, false, 0f, 0, 0)
        root.addView(box)
        box.applyFrame(10, 10, 50, 50)
        pixels.eraseColor(Color.WHITE)
        root.draw(Canvas(pixels))
        assertEquals(128f, Color.green(pixels.getPixel(25, 25)).toFloat(), 2f)
    }
}
