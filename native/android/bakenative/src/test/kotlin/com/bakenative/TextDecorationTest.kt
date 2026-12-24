package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextDecorationTest {
    @get:Rule val core = CoreLineThrough()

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
    fun textMeasurerHandlesCrLfAndStandaloneCarriageReturn() {
        val measurer = BakeTextMeasurer(density = 2f)
        fun unpackH(packed: Long): Float = java.lang.Float.intBitsToFloat((packed and 0xFFFFFFFFL).toInt())

        val single = unpackH(measurer.measure("Hello", 16f, 400, 0, 300f))
        val crlf = unpackH(measurer.measure("Hello\r\nWorld", 16f, 400, 0, 300f))
        val standaloneCr = unpackH(measurer.measure("Hello\rWorld", 16f, 400, 0, 300f))
        assertEquals(single * 2f, crlf, 0.01f)
        assertEquals(single * 2f, standaloneCr, 0.01f)
    }
}
