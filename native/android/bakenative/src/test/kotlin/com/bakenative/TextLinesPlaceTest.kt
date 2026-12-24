package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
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
    @get:Rule val core = CoreLineThrough()
    @get:Rule val fonts = CoreFontAnswers()

    @Before
    fun openBundle() = BakeFontRegistry.replaceManifestFontFaces(
        listOf(
            BakeFontFaceRule(
                family = FAMILY, familyLower = FAMILY.lowercase(), weightMin = 400, weightMax = 400, italic = false,
                unicodeRanges = emptyList(), file = parityFontFile("Sans"), assetPath = null, assets = null,
                isVariable = false,
            ),
        ),
    )

    @After
    fun closeBundle() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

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

    private fun drawn(size: Float, offset: Float?, scale: Float, ascent: Int, inline: Boolean): ChromiumTextLine {
        val decoration = if (offset == null) 2 else 1
        val plain = picture(size, 0, offset, scale, ascent, inline)
        val ink = (0 until plain.width).filter { x -> (0 until plain.height).any { plain.getPixel(x, it) != Color.WHITE } }
        // "H   H": the middle of the widest gap between two columns with ink.
        val (left, right) = ink.zipWithNext().maxByOrNull { (a, b) -> b - a } ?: throw AssertionError("no text was drawn")
        assertTrue("SETUP: a gap between the letters, $left to $right", right - left > size * scale / 4)
        val baseline = (0 until plain.height).last { y -> (0..left).any { plain.getPixel(it, y) != Color.WHITE } } + 1
        val lined = picture(size, decoration, offset, scale, ascent, inline)
        val gap = (left + right) / 2
        val rows = (0 until lined.height).filter { lined.getPixel(gap, it) != Color.WHITE }
        assertTrue("$size px, offset $offset: no line was drawn", rows.isNotEmpty())
        assertTrue("$size px, offset $offset: full rows", rows.all { lined.getPixel(gap, it) == Color.BLACK })
        return ChromiumTextLine(rows.first() - baseline, rows.last() - rows.first() + 1)
    }

    private fun picture(size: Float, decoration: Int, offset: Float?, scale: Float, ascent: Int, inline: Boolean): Bitmap {
        val view = BakeText(RuntimeEnvironment.getApplication())
        assertEquals("SETUP: the density", scale, view.density, 0f)
        val (width, height) = (200 * scale).toInt() to (60 * scale).toInt()
        view.applyFrame(0, 0, width, height)
        view.applyText(
            TEXT, Color.BLACK, size * scale, 400, 1, 0, textDecoration = decoration, lineHeightPx = height.toFloat(),
        )
        view.applyTextExtras(FAMILY, FONT_SYNTHESIS_ALL, "", 0, offset ?: Float.NaN)
        if (inline) {
            val piece = BakeInlineTextFragment(
                w = 150f, h = 60f, baseline = (40 * scale).toInt() / scale, ascent = ascent / scale, descent = 10f,
                utf16End = TEXT.length,
            )
            view.applyInlinePaint(emptyList(), listOf(piece))
            view.applyInlineRuns(listOf(BakeInlineRun(TEXT, FAMILY, Color.BLACK, size, 400, false, decoration, 0f, 60f)))
        }
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        view.draw(Canvas(bitmap))
        return bitmap
    }

    private companion object {
        const val FAMILY = "Bake Parity Sans"
        const val TEXT = "H\u00a0\u00a0\u00a0H"
    }
}
