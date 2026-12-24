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
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Where a line-through of a 40 px text is painted, read from the pixels (#442).
 * Chromium 159 confirmed the rule of the expected numbers in 114 of 114 lines (docs/design/text-line-through.md).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LineThroughPlaceTest {
    @get:Rule val core = CoreLineThrough()

    @Test
    @Config(sdk = [28, 34], qualifiers = "mdpi")
    fun aLineThroughIsWhereChromiumPutsItAt1x() = check(1)

    @Test
    @Config(sdk = [28, 34], qualifiers = "xxhdpi")
    fun aLineThroughIsWhereChromiumPutsItAt3x() = check(3)

    @Test
    @Config(sdk = [28, 34], qualifiers = "xxhdpi")
    fun aLineThroughOfAnInlinePieceIsWhereChromiumPutsIt() = check(3, inline = true)

    private fun picture(density: Int, decoration: Int, inline: Boolean): Bitmap {
        val view = BakeText(RuntimeEnvironment.getApplication())
        assertEquals("the density of the test", density.toFloat(), view.density, 0f)
        view.applyFrame(0, 0, 200 * density, 50 * density)
        view.applyText(
            TEXT, Color.BLACK, 40f * density, 400, 1, 0,
            textDecoration = decoration, lineHeightPx = 50f * density,
        )
        if (inline) {
            val piece = BakeInlineTextFragment(
                w = 100f, h = 50f, baseline = 40f, ascent = ascent, descent = 10f, utf16End = TEXT.length,
            )
            view.applyInlinePaint(emptyList(), listOf(piece))
            view.applyInlineRuns(listOf(BakeInlineRun(TEXT, "", Color.BLACK, 40f, 400, false, decoration, 0f, 50f)))
        }
        val bitmap = Bitmap.createBitmap(200 * density, 50 * density, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        view.draw(Canvas(bitmap))
        return bitmap
    }

    private val ascent = round(-Paint().apply { textSize = 40f }.fontMetrics.ascent)

    private fun Bitmap.dark(x: Int, y: Int) = Color.red(getPixel(x, y)) < 128

    private fun check(density: Int, inline: Boolean = false) {
        val plain = picture(density, 0, inline)
        val letter = (0 until plain.height).lastOrNull { y -> (0 until 30 * density).any { x -> plain.dark(x, y) } }
        val baseline = (requireNotNull(letter) { "the text was not drawn" } + 1f) / density
        // The middle of the gap in "H   H", clear of both letters.
        val gap = 45 * density
        assertTrue("the gap has no ink without a line", (0 until plain.height).none { plain.dark(gap, it) })

        val struck = picture(density, 2, inline)
        val rows = (0 until struck.height).filter { struck.dark(gap, it) }
        assertTrue("no line was drawn", rows.isNotEmpty())

        val thickness = max(1f, 40f / 10f)
        val top = floor((baseline - ascent).roundToInt() + 2f * ascent / 3f - thickness / 2f + 0.5f)
        val seen = "baseline $baseline, ascent $ascent, density $density"
        assertEquals("top ($seen)", top, rows.first() / density.toFloat(), 0.01f)
        assertEquals("thickness ($seen)", floor(thickness), (rows.last() - rows.first() + 1f) / density, 0.01f)
    }

    private companion object {
        const val TEXT = "H\u00a0\u00a0\u00a0H"
    }
}
