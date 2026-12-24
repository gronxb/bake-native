package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.round
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Where a line-through of a 40 px text is painted, read from the pixels (#442).
 * UNCONFIRMED: the expected numbers are calculated from Chromium's source, not measured yet.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LineThroughPlaceTest {
    @Test
    @Config(sdk = [28, 34], qualifiers = "mdpi")
    fun aLineThroughIsWhereChromiumPutsItAt1x() = check(1)

    @Test
    @Config(sdk = [28, 34], qualifiers = "xxhdpi")
    fun aLineThroughIsWhereChromiumPutsItAt3x() = check(3)

    private fun picture(density: Int, decoration: Int): Bitmap {
        val view = BakeText(RuntimeEnvironment.getApplication())
        assertEquals("the density of the test", density.toFloat(), view.density, 0f)
        view.applyFrame(0, 0, 200 * density, 50 * density)
        view.applyText(
            "H\u00a0\u00a0\u00a0H", Color.BLACK, 40f * density, 400, 1, 0,
            textDecoration = decoration, lineHeightPx = 50f * density,
        )
        val bitmap = Bitmap.createBitmap(200 * density, 50 * density, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        view.draw(Canvas(bitmap))
        return bitmap
    }

    private fun Bitmap.dark(x: Int, y: Int) = Color.red(getPixel(x, y)) < 128

    private fun check(density: Int) {
        val plain = picture(density, 0)
        val letter = (0 until plain.height).lastOrNull { y -> (0 until 30 * density).any { x -> plain.dark(x, y) } }
        val baseline = (requireNotNull(letter) { "the text was not drawn" } + 1f) / density
        // The middle of the gap in "H   H", clear of both letters.
        val gap = 45 * density
        assertTrue("the gap has no ink without a line", (0 until plain.height).none { plain.dark(gap, it) })

        val struck = picture(density, 2)
        val rows = (0 until struck.height).filter { struck.dark(gap, it) }
        assertTrue("no line was drawn", rows.isNotEmpty())

        val ascent = round(-Paint().apply { textSize = 40f }.fontMetrics.ascent)
        val thickness = max(1f, 40f / 10f)
        val top = floor((baseline - ascent).roundToInt() + 2f * ascent / 3f - thickness / 2f + 0.5f)
        val seen = "baseline $baseline, ascent $ascent, density $density"
        assertEquals("top ($seen)", top, rows.first() / density.toFloat(), 0.01f)
        assertEquals("thickness ($seen)", floor(thickness), (rows.last() - rows.first() + 1f) / density, 0.01f)
    }
}
