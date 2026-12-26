package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The core places the lines of a text that is wider than its box (#532). The view draws them there. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NarrowTextTest {
    @get:Rule val core = CoreFontAnswers()

    private class RecordingCanvas : Canvas(Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888)) {
        val drawn = ArrayList<Pair<String, Float>>()

        override fun drawTextRun(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int,
            x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            drawn.add(text.substring(start, end) to x)
        }

        override fun drawTextRun(
            text: CharArray, index: Int, count: Int, contextIndex: Int, contextCount: Int,
            x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            drawn.add(String(text, index, count) to x)
        }
    }

    private fun piece(start: Int, end: Int, line: Int, x: Float, w: Float) = BakeInlineTextFragment(
        x = x, y = line * 20f, w = w, h = 18f, baseline = line * 20f + 14f, ascent = 14f, descent = 4f,
        utf16Start = start, utf16End = end, line = line,
    )

    private fun view(width: Int, x: Float) = BakeText(RuntimeEnvironment.getApplication()).also {
        it.layout(0, 0, width, 40)
        it.applyInlinePaint(emptyList(), listOf(piece(0, 4, 0, x, 30f), piece(5, 8, 1, x, 24f)))
        it.applyInlineRuns(listOf(BakeInlineRun("Mina Kim", "", Color.BLACK, 16f, 400, false, 0, 0f, 20f)))
    }

    @Test
    fun aBoxWithoutWidthDrawsItsLines() {
        for (width in listOf(0, 10)) {
            val canvas = RecordingCanvas()
            view(width, 0f).drawBakeText(canvas)
            assertEquals("a view $width px wide", listOf("Mina" to 0f, "Kim" to 0f), canvas.drawn)
        }
    }

    @Test
    fun thePiecesOutsideTheBoxAreKnown() {
        val density = RuntimeEnvironment.getApplication().resources.displayMetrics.density
        assertEquals(30f * density, view(0, 0f).inlineTextRightPx(), 0.01f)
        assertEquals(0f, view(0, 0f).inlineTextLeftPx(), 0.01f)
        assertEquals(-30f * density, view(0, -30f).inlineTextLeftPx(), 0.01f)
        assertEquals(0f, view(0, -30f).inlineTextRightPx(), 0.01f)
        // The pieces are placed from the corner of the content box: the padding moves them.
        fun padded(x: Float) = view(10, x).also { it.applyTextInsets(0f, 0f, 0f, 10f * density) }
        assertEquals(40f * density, padded(0f).inlineTextRightPx(), 0.01f)
        assertEquals(-20f * density, padded(-30f).inlineTextLeftPx(), 0.01f)
    }
}
