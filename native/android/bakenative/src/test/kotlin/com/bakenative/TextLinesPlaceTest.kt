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

/** The pixel rows of an underline and a line-through are the ones Chromium drew at the same scale (#442, #1007). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLinesPlaceTest {
    @get:Rule val core = CoreDecorationLines()
    @get:Rule val font: TestRule = parityFont()

    @Test @Config(qualifiers = "mdpi")
    fun aLineOfTextAt1x() = check(1f, inline = false)

    @Test @Config(qualifiers = "xhdpi")
    fun aLineOfTextAt2x() = check(2f, inline = false)

    @Test @Config(qualifiers = "420dpi")
    fun aLineOfTextAt2_625x() = check(2.625f, inline = false)

    @Test @Config(qualifiers = "xxhdpi")
    fun aLineOfTextAt3x() = check(3f, inline = false)

    @Test @Config(qualifiers = "mdpi")
    fun anInlinePieceAt1x() = check(1f, inline = true)

    @Test @Config(qualifiers = "420dpi")
    fun anInlinePieceAt2_625x() = check(2.625f, inline = true)

    @Test @Config(qualifiers = "xxhdpi")
    fun anInlinePieceAt3x() = check(3f, inline = true)

    @Test @Config(qualifiers = "xhdpi")
    fun aPlainLineAtHalfADevicePixel() {
        val ascent = ChromiumTextLines.parityAscent(32f)
        val want = ChromiumTextLines.underline(Float.NaN, 32f, ascent, 2f)
        assertEquals(want, drawn(16f, Float.NaN, 2f, ascent, inline = false, inset = 0.5f))
        assertEquals("unrounded baseline sent to the core", 0.5f, core.lastBaseline % 1f, 0f)
    }

    /** `null` is a line-through, `NaN` an underline with `text-underline-offset: auto`. */
    private fun check(scale: Float, inline: Boolean) {
        val wrong = ArrayList<String>()
        for (size in listOf(13f, 16f, 20f, 32f)) for (offset in listOf(null, Float.NaN, -1.5f, 0f, 1.5f, 3f)) {
            val sizePx = size * scale
            val ascent = ChromiumTextLines.parityAscent(sizePx)
            val want = if (offset == null) {
                ChromiumTextLines.lineThrough(sizePx, ascent, scale)
            } else {
                ChromiumTextLines.underline(offset, sizePx, ascent, scale)
            }
            val got = drawn(size, offset, scale, ascent, inline)
            if (got != want) wrong += "$size px, ${offset?.let { "underline $it" } ?: "line-through"}: $got, Chromium $want"
        }
        assertEquals("at ${scale}x", "", wrong.joinToString("\n"))
    }

    private fun drawn(
        size: Float, offset: Float?, scale: Float, ascent: Int, inline: Boolean, inset: Float = 0f,
    ): ChromiumTextLine {
        val decoration = if (offset == null) 2 else 1
        val plain = picture(size, 0, offset, scale, ascent, inline, inset)
        val ink = (0 until plain.width).filter { x -> (0 until plain.height).any { plain.getPixel(x, it) != Color.WHITE } }
        // "H   H": the middle of the widest gap between two columns with ink.
        val (left, right) = ink.zipWithNext().maxByOrNull { (a, b) -> b - a } ?: throw AssertionError("no text was drawn")
        assertTrue("SETUP: a gap between the letters, $left to $right", right - left > size * scale / 4)
        fun glyphBaseline(b: Bitmap) = (0 until b.height).last { y -> (0..left).any { b.getPixel(it, y) != Color.WHITE } } + 1
        val baseline = glyphBaseline(plain)
        if (inset == 0.5f) {
            val zero = picture(size, 0, offset, scale, ascent, inline, 0f)
            assertEquals("the glyph also moves one row", glyphBaseline(zero) + 1, baseline)
        }
        val lined = picture(size, decoration, offset, scale, ascent, inline, inset)
        val gap = (left + right) / 2
        val rows = (0 until lined.height).filter { lined.getPixel(gap, it) != Color.WHITE }
        assertTrue("$size px, offset $offset: no line was drawn", rows.isNotEmpty())
        assertTrue("$size px, offset $offset: full rows", rows.all { lined.getPixel(gap, it) == Color.BLACK })
        if (inset == 0.5f) {
            val lastInk = (0 until rows.first()).last { y -> (0..left).any { lined.getPixel(it, y) != Color.WHITE } }
            assertEquals("glyph in the underlined image", baseline, lastInk + 1)
        }
        return ChromiumTextLine(rows.first() - baseline, rows.last() - rows.first() + 1)
    }

    private fun picture(
        size: Float, decoration: Int, offset: Float?, scale: Float, ascent: Int, inline: Boolean, inset: Float,
    ): Bitmap {
        val view = BakeText(RuntimeEnvironment.getApplication())
        assertEquals("SETUP: the density", scale, view.density, 0f)
        val (width, height) = (200 * scale).toInt() to (60 * scale).toInt()
        view.applyFrame(0, 0, width, height)
        view.applyText(
            TEXT, Color.BLACK, size * scale, 400, 1, 0, textDecoration = decoration, lineHeightPx = height.toFloat(),
            insetTopPx = inset,
        )
        view.applyTextExtras(PARITY_FONT, FONT_SYNTHESIS_ALL, "", 0, offset ?: Float.NaN)
        if (inline) {
            val piece = BakeInlineTextFragment(
                w = 150f, h = 60f, baseline = (40 * scale).toInt() / scale, ascent = ascent / scale, descent = 10f,
                utf16End = TEXT.length,
            )
            view.applyInlinePaint(emptyList(), listOf(piece))
            view.applyInlineRuns(listOf(BakeInlineRun(TEXT, PARITY_FONT, Color.BLACK, size, 400, false, decoration, 0f, 60f)))
        }
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        view.draw(Canvas(bitmap))
        return bitmap
    }

    private companion object {
        const val TEXT = "H\u00a0\u00a0\u00a0H"
    }
}
