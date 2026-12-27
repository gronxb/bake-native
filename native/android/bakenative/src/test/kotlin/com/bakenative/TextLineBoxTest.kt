package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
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

/**
 * CSS Inline 3 §2: the first line box starts at the top of the content box, however high that box is.
 * A `<Text>` that a row stretches is higher than its line, and its line stays at the top.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLineBoxTest {
    private class Case(
        val text: String = "HHH",
        val family: String = "",
        val maxLines: Int = 0,
        val textAlign: Int = 0,
        val textOverflow: Int = 0,
        val direction: Int = 0,
        val decoration: Int = 0,
        val shadow: String = "",
        val width: Int = 200,
    )

    @get:Rule val core = CoreFontAnswers()
    @get:Rule val lines = CoreDecorationLines()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", File(fonts, "BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() {
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        BakeTypefaceCache.setDefaultFamily(null)
    }

    /** The first and the last row with ink, from the top of the content box. */
    private fun ink(case: Case, contentHeight: Int, lineHeight: Float, fontSize: Float = 20f): IntRange {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = case.text, argb = Color.BLACK, fontSizePx = fontSize, weight = 400, maxLines = case.maxLines,
            textAlign = case.textAlign, textDecoration = case.decoration, textOverflow = case.textOverflow,
            direction = case.direction, lineHeightPx = lineHeight, insetTopPx = TOP.toFloat(),
        )
        view.applyTextExtras(case.family, FONT_SYNTHESIS_ALL, case.shadow)
        view.applyFrame(0, 0, case.width, TOP + contentHeight)
        if (case.family.isNotEmpty()) assertEquals("one run for each font", 2, view.resolvedRuns?.size)
        val pixels = Bitmap.createBitmap(case.width, 240, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(pixels))
        val rows = (0 until pixels.height).filter { y ->
            (0 until pixels.width).any { x -> Color.alpha(pixels.getPixel(x, y)) >= 128 }
        }
        assertTrue("no ink", rows.isNotEmpty())
        return rows.first() - TOP..rows.last() - TOP
    }

    /**
     * The font at 20 px has an ascent of 23 and a descent of 6, so a `normal` line is 29 px high. In a line
     * of 40 px, half of the other 11 px is above the text, rounded down.
     */
    private fun assertLineStaysAtTheTop(case: Case) {
        for ((lineHeight, lineBox) in listOf(0f to 29, 40f to 40)) {
            val own = ink(case, lineBox, lineHeight)
            for (height in listOf(lineBox - 6, lineBox + 1, lineBox + 31)) {
                assertEquals("line-height $lineHeight in $height px", own, ink(case, height, lineHeight))
            }
        }
    }

    /** `H` stands on the baseline: its last row is the one above it. */
    @Test
    fun aLineInABoxOfItsOwnHeightStandsOnChromiumsBaseline() {
        assertEquals(23 - 1, ink(Case(), 29, 0f).last)
        assertEquals(5 + 23 - 1, ink(Case(), 40, 40f).last)
    }

    @Test
    fun aStretchedTextKeepsItsLineAtTheTop() {
        assertEquals(23 - 1, ink(Case(), 60, 0f).last)
        assertEquals(5 + 23 - 1, ink(Case(), 90, 40f).last)
    }

    /**
     * 15px text in a 20px line at 2.625x (#456). The line is 52.5 px high, its box 53 px. The text is 57 px
     * high, so it starts 3 px above the line, not 2. Chromium's ink ends 43 px below the top of the box.
     */
    @Test
    fun aBoxRoundedUpByHalfAPixelDoesNotMoveTheLine() {
        assertEquals(43 - 1, ink(Case(), 53, 52.5f, fontSize = 39.375f).last)
    }

    @Test
    fun leftToRight() = assertLineStaysAtTheTop(Case())

    @Test
    fun rightToLeft() = assertLineStaysAtTheTop(Case(direction = 1))

    @Test
    fun justified() = assertLineStaysAtTheTop(Case(textAlign = 3))

    @Test
    fun noWrap() = assertLineStaysAtTheTop(Case(text = "HHH HHH HHH", maxLines = 1, width = 80))

    @Test
    fun cutWithAnEllipsis() =
        assertLineStaysAtTheTop(Case(text = "HHH HHH HHH", maxLines = 1, textOverflow = 1, width = 80))

    @Test
    fun shadow() = assertLineStaysAtTheTop(Case(shadow = "0,9,0,-16777216"))

    @Test
    fun underline() = assertLineStaysAtTheTop(Case(decoration = 1))

    @Test
    fun twoFonts() {
        BakeFontRegistry.replaceManifestFontFaces(
            listOf("BakeParitySans-Regular.ttf" to 0..0x7f, "BakeParityHebrew-Regular.ttf" to 0x590..0x5ff)
                .map { (file, range) ->
                    BakeFontFaceRule(
                        family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                        italic = false, unicodeRanges = listOf(range), file = File(fonts, file), assetPath = null,
                        assets = null, isVariable = false,
                    )
                },
        )
        assertLineStaysAtTheTop(Case(text = "HH\u05e9\u05dc", family = "Two Files"))
    }

    /** The control: lines under each other never depended on the height of the box. */
    @Test
    fun twoLines() = assertLineStaysAtTheTop(Case(text = "HHH\nHHH"))

    private companion object {
        /** Insets keep the ink above a line inside the bitmap. */
        const val TOP = 40
    }
}
