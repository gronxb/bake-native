package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.SystemClock
import android.text.TextPaint
import android.view.MotionEvent
import android.view.View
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
import org.robolectric.annotation.GraphicsMode
import kotlin.math.ceil

/** Text and touch on Android 9, which has neither MeasuredText nor View.getAnimationMatrix. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeAndroid9Test {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val host = createPointerTestHost(activity)

    private fun widthPx(text: String, sizeDp: Float): Float =
        Float.fromBits((host.measureText(text, sizeDp, 400, 0, -1f) ushr 32).toInt()) * host.density

    private fun textView(text: String, sizeDp: Float, rtl: Boolean): BakeText {
        val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
        view.applyText(text, Color.BLACK, sizeDp * host.density, 400, 0, 0)
        if (rtl) view.textDirection = 1
        return view
    }

    @Test
    fun textIsDrawnAtItsMeasuredWidth() {
        for (text in listOf("AV office", "Buy now", "1,234.50", "\u05e9\u05dc\u05d5\u05dd", "A \u05d0 B")) {
            val measured = widthPx(text, 16f)
            val view = textView(text, 16f, rtl = false)
            view.layout(0, 0, ceil(measured).toInt(), 80)
            val pixels = Bitmap.createBitmap(400, 80, Bitmap.Config.ARGB_8888)
            view.drawBakeText(Canvas(pixels))
            assertTrue(text, view.canUseDirectSingleLine)
            assertNull(text, view.directLine)
            // The measured width is rounded up to 1/64 of a device pixel.
            assertEquals(text, view.measuredDirectW, measured, 1f / 64 + 0.001f)
            assertTrue(text, (0 until 80).any { y -> (0 until 400).any { x -> pixels.getPixel(x, y) != 0 } })
        }
    }

    @Test
    fun textLaidOutAtItsMeasuredWidthStaysOnOneLine() {
        for (rtl in listOf(false, true)) {
            for (text in listOf("AV office hours", "Total 1,234.50 KRW", "\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd")) {
                for (sizeDp in listOf(11f, 13.5f, 16f, 27f)) {
                    val view = textView(text, sizeDp, rtl)
                    val width = ceil(widthPx(text, sizeDp)).toInt()
                    view.layout(0, 0, width, 200)
                    assertEquals("$text $sizeDp rtl=$rtl", 1, view.ensureLayout(width).lineCount)
                }
            }
        }
    }

    @Test
    @Config(sdk = [28, 29])
    fun shapedLinesStartAtAndroid10() {
        val line = BakeTextLines().line("Office", TextPaint().apply { textSize = 16f })
        if (android.os.Build.VERSION.SDK_INT >= 29) assertNotNull(line) else assertNull(line)
    }

    @Test
    fun aSkewedViewIsHitAndMappedAtTheSamePlaceAndReturnsWhenTheMatrixIsRemoved() {
        val root = FrameLayout(activity)
        val child = BakeView(activity)
        root.addView(child)
        activity.setContentView(root)
        root.layout(0, 0, 400, 400)
        child.layout(40, 60, 140, 160)

        fun at(x: Float, y: Float): Pair<Float, Float> {
            val mapped = FloatArray(2)
            assertTrue(mapViewPointToAncestorPxInto(child, root, x, y, mapped))
            val local = FloatArray(2)
            assertTrue(transformPointToChildLocal(root, child, mapped[0], mapped[1], local))
            assertEquals(x, local[0], 0.01f)
            assertEquals(y, local[1], 0.01f)
            val now = SystemClock.uptimeMillis()
            val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, mapped[0], mapped[1], 0)
            val inChild = checkNotNull(obtainChildMotionEvent(root, child, down))
            assertEquals(x, inChild.x, 0.01f)
            assertEquals(y, inChild.y, 0.01f)
            inChild.recycle()
            down.recycle()
            return mapped[0] to mapped[1]
        }

        assertEquals(50f to 70f, at(10f, 10f))
        // x' = x + 0.5 y, moved by (30, 20), around the top left corner. Not a rotation or a scale.
        BakeStickyHelper.applyBaseTransformMatrix(child, 1f, 0f, 0.5f, 1f, 30f, 20f, 0f, 0f)
        assertEquals(85f to 90f, at(10f, 10f))
        BakeStickyHelper.applyBaseTransform(child, 0f, 0f, 1f, 1f, 0f, 0f, 0f)
        assertEquals(50f to 70f, at(10f, 10f))
    }

    @Test
    fun aDelegateFromTheHostOrTheAppIsRemembered() {
        val inline = """{"children":[{"role":"link","testId":"terms"}]}"""
        val plain = textView("Terms", 16f, rtl = false)
        plain.setInlineAccessibility(inline)
        assertTrue(plain.hasAccessibilityDelegate)

        val delegate = View.AccessibilityDelegate()
        val box = BakeView(activity)
        assertTrue(BakeA11yPrune.isInert(box))
        box.accessibilityDelegate = delegate
        assertTrue(!BakeA11yPrune.isInert(box))
        box.accessibilityDelegate = null
        assertTrue(BakeA11yPrune.isInert(box))
    }
}
