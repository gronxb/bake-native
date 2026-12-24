package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextDecorationTest {
    @get:Rule val core = CoreDecorationLines()
    @get:Rule val font: TestRule = parityFont()

    private fun countNonWhite(b: Bitmap): Int {
        var n = 0
        for (y in 0 until b.height) {
            for (x in 0 until b.width) {
                if (b.getPixel(x, y) != Color.WHITE) n++
            }
        }
        return n
    }

    @Test
    fun bakeTextDrawsStrikethroughPixelsAcrossSpaces() {
        val ctx = RuntimeEnvironment.getApplication()
        val plain = BakeText(ctx)
        val struck = BakeText(ctx)
        plain.applyFrame(0, 0, 120, 40)
        struck.applyFrame(0, 0, 120, 40)
        for (view in listOf(plain, struck)) view.applyTextExtras(PARITY_FONT, FONT_SYNTHESIS_ALL, "")
        plain.applyText("      ", Color.BLACK, 20f, 400, 1, 0, textDecoration = 0)
        struck.applyText("      ", Color.BLACK, 20f, 400, 1, 0, textDecoration = 2)

        val bmpPlain = Bitmap.createBitmap(120, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        val bmpStruck = Bitmap.createBitmap(120, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        plain.draw(Canvas(bmpPlain))
        struck.draw(Canvas(bmpStruck))

        assertEquals(0, countNonWhite(bmpPlain))
        assertTrue("Expected strikethrough line to paint pixels", countNonWhite(bmpStruck) > 10)
    }

    @Test
    fun theCoreIsAskedOnceForEachLineOfTextWithADecoration() {
        fun questions(decoration: Int, direction: Int = 0): Int {
            val view = BakeText(RuntimeEnvironment.getApplication())
            view.applyFrame(0, 0, 300, 100)
            view.applyTextExtras(PARITY_FONT, FONT_SYNTHESIS_ALL, "")
            view.applyText("HH\nHH", Color.BLACK, 20f, 400, 0, 0, textDecoration = decoration, direction = direction)
            val before = core.questions
            view.draw(Canvas(Bitmap.createBitmap(300, 100, Bitmap.Config.ARGB_8888)))
            return core.questions - before
        }
        assertEquals("no line", 0, questions(0))
        assertEquals("underline", 2, questions(1))
        assertEquals("line-through", 2, questions(2))
        assertEquals("both", 2, questions(3))
        assertEquals("right to left, both", 2, questions(3, direction = 1))
    }

    @Test
    fun textMeasurerHandlesCrLfAndStandaloneCarriageReturn() {
        val measurer = BakeTextMeasurer(density = 2f)
        fun unpackH(packed: Long): Float = java.lang.Float.intBitsToFloat((packed and 0xFFFFFFFFL).toInt())

        val single = unpackH(measurer.measure("Hello", 16f, 400, 0, 300f))
        val crlf = unpackH(measurer.measure("Hello\r\nWorld", 16f, 400, 0, 300f))
        val standaloneCr = unpackH(measurer.measure("Hello\rWorld", 16f, 400, 0, 300f))
        assertEquals(single * 2f, crlf, 0.01f)
        assertEquals(single * 2f, standaloneCr, 0.01f)
    }

    @Test
    fun bakeTextUnderlineOffsetShiftsPaintedUnderlineYForLtrAndRtl() {
        val ctx = RuntimeEnvironment.getApplication()

        fun lowestNonWhiteY(textDirection: Int, offsetDp: Float): Int {
            val view = BakeText(ctx)
            view.applyFrame(0, 0, 160, 60)
            view.applyText(
                str = "      ",
                argb = Color.BLACK,
                fontSizePx = 16f,
                weight = 400,
                maxLines = 1,
                textAlign = 0,
                textDecoration = 1,
                direction = textDirection,
            )
            view.applyTextExtras(
                fontFamilyCsv = PARITY_FONT,
                fontSynthesis = FONT_SYNTHESIS_ALL,
                textShadowSpec = "",
                fontVariantNumeric = 0,
                underlineOffsetDp = offsetDp,
            )
            val bmp = Bitmap.createBitmap(160, 60, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
            view.draw(Canvas(bmp))
            var maxY = -1
            for (y in 0 until bmp.height) {
                for (x in 0 until bmp.width) {
                    if (bmp.getPixel(x, y) != Color.WHITE && y > maxY) {
                        maxY = y
                    }
                }
            }
            return maxY
        }

        // LTR: explicit 3dp offset must shift the underline as far below 0dp offset.
        val ltrZero = lowestNonWhiteY(textDirection = 0, offsetDp = 0f)
        val ltrThree = lowestNonWhiteY(textDirection = 0, offsetDp = 3f)
        assertTrue("Expected LTR underline pixels at offset 0 (got $ltrZero)", ltrZero >= 0)
        assertTrue("Expected LTR underline at offset 3 ($ltrThree) below offset 0 ($ltrZero)", ltrThree >= ltrZero + 3)

        // RTL: explicit 3dp offset must also shift the underline as far below 0dp offset.
        val rtlZero = lowestNonWhiteY(textDirection = 1, offsetDp = 0f)
        val rtlThree = lowestNonWhiteY(textDirection = 1, offsetDp = 3f)
        assertTrue("Expected RTL underline pixels at offset 0 (got $rtlZero)", rtlZero >= 0)
        assertTrue("Expected RTL underline at offset 3 ($rtlThree) below offset 0 ($rtlZero)", rtlThree >= rtlZero + 3)
    }
}
