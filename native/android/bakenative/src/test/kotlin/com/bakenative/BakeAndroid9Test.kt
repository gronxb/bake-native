package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.SystemClock
import android.text.TextPaint
import android.view.DisplayCutout
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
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
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter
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
    fun textIsMeasuredForItsLinesAndPlacedByItsLetters() {
        for (text in listOf("AV office", "Buy now", "1,234.50", "\u05e9\u05dc\u05d5\u05dd", "A \u05d0 B")) {
            val measured = widthPx(text, 16f)
            val view = textView(text, 16f, rtl = false)
            view.layout(0, 0, ceil(measured).toInt(), 80)
            val pixels = Bitmap.createBitmap(400, 80, Bitmap.Config.ARGB_8888)
            view.drawBakeText(Canvas(pixels))
            assertTrue(text, view.canUseDirectSingleLine)
            assertNull(text, view.directLine)
            // The measured width is the one lines are broken with, rounded up to 1/64 of a device pixel. The letters are
            // drawn at their own size, where Android rounds each to 1/256 px (#514).
            assertEquals(text, BakeTextLineBreaker.widestLinePx(text, view.paint, null), measured, 1f / 64 + 0.001f)
            val letters = view.paint.getRunAdvance(text, 0, text.length, 0, text.length, false, text.length)
            assertEquals(text, letters, view.drawnLineW, 0.001f)
            assertTrue(text, (0 until 80).any { y -> (0 until 400).any { x -> pixels.getPixel(x, y) != 0 } })
        }
    }

    @Test
    fun textLaidOutAtItsMeasuredWidthStaysOnOneLine() {
        for (rtl in listOf(false, true)) {
            for (text in listOf("AV office hours", "Total 1,234.50 KRW")) {
                for (sizeDp in listOf(11f, 13.5f, 16f, 27f)) {
                    val view = textView(text, sizeDp, rtl)
                    val width = ceil(widthPx(text, sizeDp)).toInt()
                    view.layout(0, 0, width, 200)
                    assertEquals("$text $sizeDp rtl=$rtl", 1, view.ensureLayout(width.toFloat()).lineCount)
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

    /** A card with space on every side. The bars and the cutout reach into it by what is left of them. */
    @Test
    @Config(sdk = [28, 29])
    fun anOffsetRootGetsTheRestOfTheBarsAndOfTheCutout() {
        val cutout = DisplayCutout(Rect(90, 0, 0, 0), listOf(Rect(0, 100, 90, 200)))
        val bars = Rect(0, 48, 0, 96)
        val insets = if (Build.VERSION.SDK_INT >= 29) {
            @Suppress("DEPRECATION")
            WindowInsets.Builder().setSystemWindowInsets(Insets.of(bars)).setStableInsets(Insets.of(bars)).setDisplayCutout(cutout).build()
        } else {
            // Android 9 has no builder.
            ReflectionHelpers.callConstructor(
                WindowInsets::class.java,
                ClassParameter.from(Rect::class.java, bars),
                ClassParameter.from(Rect::class.java, null),
                ClassParameter.from(Rect::class.java, bars),
                ClassParameter.from(Boolean::class.javaPrimitiveType, false),
                ClassParameter.from(Boolean::class.javaPrimitiveType, false),
                ClassParameter.from(DisplayCutout::class.java, cutout),
            )
        }
        // In a window, or every view says that it starts at 0, 0.
        val decor = activity.window.decorView as ViewGroup
        val window = FrameLayout(activity)
        val card = FrameLayout(activity)
        decor.addView(window)
        window.addView(card)
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.mount(card) { _, _, _ -> }
        fun place(left: Int, top: Int, right: Int, bottom: Int): List<Int> {
            decor.layout(0, 0, 400, 800)
            window.layout(0, 0, 400, 800)
            card.layout(left, top, right, bottom)
            root.layout(0, 0, right - left, bottom - top)
            root.dispatchApplyWindowInsets(insets)
            return listOf(root.windowSafeTopPx, root.windowSafeRightPx, root.windowSafeBottomPx, root.windowSafeLeftPx)
        }
        assertEquals(listOf(48, 0, 96, 90), place(0, 0, 400, 800))
        assertEquals(listOf(18, 0, 56, 70), place(20, 30, 390, 760))
        // Clear of everything: never below zero.
        assertEquals(listOf(0, 0, 0, 0), place(100, 100, 300, 600))
        root.destroy()
    }
}
