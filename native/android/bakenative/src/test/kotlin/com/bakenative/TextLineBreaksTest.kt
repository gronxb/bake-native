package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import com.bakenative.batch.CountedLines
import java.io.File
import kotlin.math.floor
import kotlin.math.roundToInt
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
 * A text is drawn with the lines it was measured with. The core made room for those, so another line lies over the
 * next element and a missing one leaves a gap (#994).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLineBreaksTest {
    private class Case(
        val text: String = "HHH HH HHHH HHH HH",
        val family: String = "",
        val textAlign: Int = 0,
        val direction: Int = 0,
        val maxLines: Int = 0,
        val textOverflow: Int = 0,
    )

    private class Drawn(val lines: Int, val right: Int)

    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    private var density = 0f

    @Before
    fun parityFonts() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", File(fonts, "BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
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
    }

    @After
    fun systemFont() {
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        BakeTypefaceCache.setDefaultFamily(null)
    }

    /** Runs [block] on a screen of 2 and of 2.625 device pixels per dp. */
    private fun onEachScreen(block: (BakeTextMeasurer) -> Unit) {
        for (dpi in listOf(320, 420)) {
            RuntimeEnvironment.setQualifiers("+${dpi}dpi")
            density = RuntimeEnvironment.getApplication().resources.displayMetrics.density
            assertEquals(dpi / 160f, density, 0f)
            block(BakeTextMeasurer(density))
        }
    }

    /** The width in dp and the number of lines the core gets for [widthDp], or for no limit. */
    private fun BakeTextMeasurer.measured(case: Case, sizeDp: Float, widthDp: Float = -1f): Pair<Float, Int> {
        fun ask(text: String, maxLines: Int, width: Float) = if (case.family.isEmpty()) {
            measure(text, sizeDp, 400, maxLines, width)
        } else {
            measureStyled(case.family, text, sizeDp, 400, false, maxLines, width, FONT_SYNTHESIS_ALL)
        }
        fun height(packed: Long) = Float.fromBits(packed.toInt())
        val packed = ask(case.text, case.maxLines, widthDp)
        return Float.fromBits((packed ushr 32).toInt()) to (height(packed) / height(ask(case.text, 1, -1f))).roundToInt()
    }

    /** Draws the text as the core places it: the view on whole pixels, the insets back to the exact width. */
    private fun drawn(case: Case, sizeDp: Float, contentPx: Float, letterSpacingPx: Float = 0f, counted: CountedLines = CountedLines.Untold): Drawn {
        val lineHeight = sizeDp * density * 3f
        val frame = floor(contentPx + 0.5f).toInt()
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = case.text, argb = Color.BLACK, fontSizePx = sizeDp * density, weight = 400, maxLines = case.maxLines,
            textAlign = case.textAlign, textOverflow = case.textOverflow, direction = case.direction,
            lineHeightPx = lineHeight, letterSpacingPx = letterSpacingPx, insetRightPx = frame - contentPx,
        )
        view.applyTextExtras(case.family, FONT_SYNTHESIS_ALL, "")
        view.applyCountedLines(counted)
        view.applyFrame(0, 0, frame, (lineHeight * 2).toInt())
        val pixels = Bitmap.createBitmap(frame + 60, (lineHeight * 12).toInt(), Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(pixels))
        val lines = HashSet<Int>()
        var right = -1
        val row = IntArray(pixels.width)
        for (y in 0 until pixels.height) {
            pixels.getPixels(row, 0, row.size, 0, y, row.size, 1)
            val last = row.indexOfLast { Color.alpha(it) >= 128 }
            if (last < 0) continue
            lines += (y / lineHeight).toInt()
            right = maxOf(right, last)
        }
        return Drawn(lines.size, right)
    }

    /** The narrowest width, in 1/64 device pixel, at which the core gets at most [lines] lines. */
    private fun BakeTextMeasurer.narrowest(case: Case, sizeDp: Float, lines: Int): Int {
        var tooNarrow = 1
        var enough = ((measured(case, sizeDp).first * density + 2f) * 64).toInt()
        while (enough - tooNarrow > 1) {
            val middle = (tooNarrow + enough) / 2
            if (measured(case, sizeDp, middle / 64f / density).second <= lines) enough = middle else tooNarrow = middle
        }
        return enough
    }

    /**
     * Goes over each width where the number of lines changes, in the smallest steps of a width, and over widths a
     * little too narrow for the whole text, which drawing once took for wide enough.
     */
    private fun assertDrawnAsMeasured(case: Case) = onEachScreen { measurer ->
        for (sizeDp in listOf(13f, 14f, 15f, 16f, 17f)) {
            for (lines in 1..2) {
                val edge = measurer.narrowest(case, sizeDp, lines)
                for (width in (-4..4).map { edge + it } + listOf(1, 2, 3, 5, 7).map { edge - it * 64 }) {
                    val want = measurer.measured(case, sizeDp, width / 64f / density).second
                    val got = drawn(case, sizeDp, width / 64f)
                    assertEquals("$sizeDp dp at $density, ${width / 64f} px wide", want, got.lines)
                    // The slack is 0.05 dp, and a glyph can touch one pixel more.
                    assertTrue("ink up to ${got.right} in ${width / 64f} px", got.right <= width / 64f + 1.2f)
                }
            }
        }
    }

    @Test
    fun leftToRight() = assertDrawnAsMeasured(Case())

    @Test
    fun centered() = assertDrawnAsMeasured(Case(textAlign = 1))

    @Test
    fun justified() = assertDrawnAsMeasured(Case(textAlign = 3))

    @Test
    fun rightToLeft() = assertDrawnAsMeasured(Case(direction = 1))

    @Test
    fun rightToLeftJustified() = assertDrawnAsMeasured(Case(direction = 1, textAlign = 3))

    @Test
    fun hebrewWithLatin() = assertDrawnAsMeasured(
        Case("\u05e9\u05dc\u05d5\u05dd HHH \u05e2\u05d5\u05dc\u05dd HH \u05e9\u05dc", family = "Two Files", direction = 1),
    )

    @Test
    fun twoFontsLeftToRight() = assertDrawnAsMeasured(Case("HHH \u05e9\u05dc\u05d5\u05dd HHHH HH", family = "Two Files"))

    @Test
    fun afterAHyphen() = assertDrawnAsMeasured(Case("HHH-HHHH HH-HH HHH"))

    @Test
    fun aWordWithoutSpaces() = assertDrawnAsMeasured(Case("HHHHHHHHHH"))

    /** `app-inline`: 288.48 px of text in a view of 288 px. */
    @Test
    fun aBoxOfTheWidthOfItsTextKeepsItsLines() = onEachScreen { measurer ->
        var roundedDown = 0
        for (direction in 0..1) {
            for (text in listOf("HHH HH", "HHH HH\nHHH HH", "HH\nHHH HH HH", "HHH-HH H")) {
                for (step in 0..24) {
                    val case = Case(text, direction = direction)
                    val sizeDp = 12f + step / 4f
                    val (widthDp, lines) = measurer.measured(case, sizeDp)
                    assertEquals(text.count { it == '\n' } + 1, lines)
                    val width = (widthDp * density * 64).roundToInt() / 64f
                    if (width % 1f in 0.2f..0.49f) roundedDown++
                    assertEquals("$text, $sizeDp dp at $density", lines, drawn(case, sizeDp, width).lines)
                }
            }
        }
        assertTrue("views narrower than their text", roundedDown > 0)
    }

    /** The width the core gets back is one at which the text has the same lines again. */
    @Test
    fun measuringAgainAtTheMeasuredWidthGivesTheSameLines() = onEachScreen { measurer ->
        for (text in listOf("HHH HH HHHH HHH HH", "HHH HH \nHHHH", "HHH-HHHH HH")) {
            for (step in 0..400) {
                val (widthDp, lines) = measurer.measured(Case(text), 15f, 40f + step * 0.37f)
                assertEquals("$text at $widthDp dp", widthDp to lines, measurer.measured(Case(text), 15f, widthDp))
            }
        }
    }

    @Test
    fun noWrapStaysOnOneLineInAnyWidth() = onEachScreen {
        for (direction in 0..1) {
            assertEquals(1, drawn(Case(maxLines = 1, direction = direction), 16f, 60.3f).lines)
        }
    }

    @Test
    fun aClampKeepsItsLinesInsideTheBox() = onEachScreen { measurer ->
        for (direction in 0..1) {
            for (clamp in 1..2) {
                val case = Case(maxLines = clamp, textOverflow = 1, direction = direction)
                val edge = measurer.narrowest(Case(direction = direction), 16f, clamp)
                for (width in listOf(edge - 192, edge - 64, edge - 10)) {
                    val got = drawn(case, 16f, width / 64f)
                    assertEquals(clamp, got.lines)
                    assertTrue("ink up to ${got.right} in ${width / 64f} px", got.right <= width / 64f + 1.2f)
                }
            }
        }
    }

    /** The core adds the spacing to a width measured without it. Its text of one line stays on one. */
    @Test
    fun aTextWithLetterSpacingStaysOnItsLine() = onEachScreen { measurer ->
        val case = Case("HHH HH")
        for (spacingDp in listOf(-0.4f, 0.4f, 2f)) {
            val width = (measurer.measured(case, 16f).first + case.text.length * spacingDp) * density
            assertEquals("$spacingDp dp at $density", 1, drawn(case, 16f, width, spacingDp * density, CountedLines.Whole).lines)
        }
    }

    /** 1 dp too narrow: Chromium 159 breaks this text, and the core makes a box of two lines for it. */
    @Test
    fun aRightToLeftTextWithLetterSpacingBreaksWhereTheCoreCountedTwoLines() = onEachScreen { measurer ->
        val case = Case("HHH HHH", direction = 1)
        val width = (measurer.measured(case, 20f).first + case.text.length - 1f) * density
        assertEquals("at $density", 2, drawn(case, 20f, width, density, CountedLines.Broken).lines)
    }
}
