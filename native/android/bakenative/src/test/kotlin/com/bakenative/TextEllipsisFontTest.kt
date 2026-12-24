package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.Spanned
import android.text.style.TypefaceSpan
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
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
 * The sign of a cut text, and its font, whatever the font of the letter it replaces. The core says which sign: "…"
 * (1), or three full stops (2) when the first font that may draw a space has no "…". The first font of the list that
 * has the sign draws it, else the app's default font.
 *
 * Measured in Chromium 159 at 1, 2, 2.625 and 3 device pixels per px, for `text-overflow` and `-webkit-line-clamp`, in
 * tests/e2e/parity5/ellipsis-font-probe.mjs. Each test names its row there.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextEllipsisFontTest {
    @get:Rule val core = CoreFontAnswers()

    private val root: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .first { File(it, "tests/e2e/parity5/fonts").isDirectory }

    private fun face(family: String, file: String, vararg ranges: IntRange) = BakeFontFaceRule(
        family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
        unicodeRanges = ranges.toList(), file = File(root, file), assetPath = null, assets = null, isVariable = false,
    )

    @Before
    fun fonts() = BakeFontRegistry.replaceManifestFontFaces(
        listOf(
            face("Two Files", SANS, 0..0x7f, SIGN..SIGN),
            face("Two Files", HEBREW, 0x590..0x5ff),
            face("Sans", SANS),
            face("Hebrew", HEBREW, 0x590..0x5ff),
            face("Second", MEDIUM),
            face("Ascii", SANS, 0..0x7f),
            face("File", NO_SIGN),
            face("No stop", SANS, 0..0x2d, 0x2f..0x7f),
            face("Letters", SANS, 0x21..0x7f),
            face("Second sign", MEDIUM, 0x21..0x7f, SIGN..SIGN),
            face("Second letters", MEDIUM, 0x21..0x7f),
        ),
    )

    @After
    fun noFiles() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    private fun fontOf(family: String): Typeface =
        checkNotNull(BakeFontRegistry.resolve(listOf(family), 400, false, FONT_SYNTHESIS_ALL, "H")).primaryTypeface

    private fun view(
        families: String, text: String, sign: Int, width: Int = WIDTH, lines: Int = 1, spacing: Float = 0f,
    ): BakeText {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = lines, textAlign = 0,
            textOverflow = sign, letterSpacingPx = spacing,
        )
        view.applyTextExtras(families, FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, width, HEIGHT)
        return view
    }

    private fun BakeText.picture(): Bitmap =
        Bitmap.createBitmap(width, HEIGHT, Bitmap.Config.ARGB_8888).also { drawBakeText(Canvas(it)) }

    /** The text that is drawn. */
    private fun BakeText.shown(): CharSequence {
        picture()
        return staticLayout?.text ?: textValue
    }

    private fun BakeText.fontAt(index: Int): Typeface? =
        (shown() as? Spanned)?.getSpans(index, index + 1, TypefaceSpan::class.java)?.lastOrNull()?.typeface
            ?: paint.typeface

    /** [view] ends in [sign] behind a letter that matches [cutLetter], and draws every character of it in [font]. */
    private fun assertSign(view: BakeText, sign: String, font: Typeface, cutLetter: String = "H") {
        val shown = view.shown().toString()
        assertEquals("the end of \"$shown\"", sign, shown.takeLast(sign.length))
        val cut = shown.dropLast(sign.length)
        assertTrue("SETUP: \"$shown\" is cut behind $cutLetter", Regex(".*$cutLetter", RegexOption.DOT_MATCHES_ALL).matches(cut))
        for (i in cut.length until shown.length) assertSame("the font of the sign in \"$shown\"", font, view.fontAt(i))
    }

    // Without spaces: the host ends the line at a space before it cuts a word.
    @Test
    fun aCutInAHebrewWordAfterLatin() = // 1 fallback, cut in Hebrew, ltr
        assertSign(view("Two Files", "HH$WORD$WORD", 1), "\u2026", fontOf("Sans"), HEBREW_LETTER)

    @Test
    fun aCutInALatinWordAfterHebrew() = // 1 fallback, cut in Latin, ltr
        assertSign(view("Two Files", "\u05e9\u05dcHHHHHHHH", 1, width = 181), "\u2026", fontOf("Sans"))

    @Test
    fun aRangeWithoutTheSign() { // 1 first font has no "…"; 4 the range leaves out "…"
        assertSign(view("Ascii, Second", LATIN, 2), "...", fontOf("Ascii"))
        assertSign(view("Ascii, Hebrew", "HH$WORD$WORD", 2), "...", fontOf("Ascii"), HEBREW_LETTER)
    }

    @Test
    fun aFileWithoutTheSign() = // 4 the file has no "…", no range
        assertSign(view("File, Second", LATIN, 2), "...", fontOf("File"))

    @Test
    fun aRangeWithoutTheSignAndTheFullStop() = // 4 the range leaves out "…" and the full stop
        assertSign(view("No stop, Second", LATIN, 2), "...", fontOf("Second"))

    @Test
    fun aNameWithoutAFont() = // 3 a name without a font, then Sans, Mono
        assertSign(view("Missing, Sans, Hebrew", "HH$WORD$WORD", 1), "\u2026", fontOf("Sans"), HEBREW_LETTER)

    @Test
    fun noRangeHasTheSpaceAndTheSecondHasTheSign() = // 7 no range has the space, the second has "…"
        assertSign(view("Letters, Second sign", LATIN, 1), "\u2026", fontOf("Second sign"))

    @Test
    fun noRangeHasTheSpaceOrTheSign() = // 7 no range has the space or "…"
        assertSign(view("Letters, Second letters", LATIN, 1), "\u2026", BakeTypefaceCache.get(400))

    @Test
    fun twoLines() {
        val hebrew = view("Two Files", "HHHH HH$WORD$WORD", 1, lines = 2)
        assertSign(hebrew, "\u2026", fontOf("Sans"), HEBREW_LETTER)
        assertEquals("lines", 2, checkNotNull(hebrew.staticLayout).lineCount)
        val stops = view("Ascii, Second", "HHHH $LATIN", 2, lines = 2)
        assertSign(stops, "...", fontOf("Ascii"))
        assertEquals("lines", 2, checkNotNull(stops.staticLayout).lineCount)
    }

    /**
     * The contract of host and core: 0 means no sign, also when the host makes more lines than the clamp allows. Chromium
     * has no such case, it draws a sign on every text that a clamp cuts. The core always sends its own lines for a
     * paragraph with a clamp, so this case cannot come from our core.
     */
    @Test
    fun noSignWhenTheCoreSendsNone() {
        val text = "HHHH HHHH HHHH"
        val view = view("Sans", text, 0, lines = 2)
        assertEquals("the two lines that are allowed", "HHHH HHHH", view.shown().toString().trimEnd())
        assertEquals("lines", 2, checkNotNull(view.staticLayout).lineCount)
    }

    /** The distances between the last three parts of the ink. */
    private fun lastSteps(view: BakeText): List<Int> {
        val picture = view.picture()
        val ink = BooleanArray(picture.width) { x -> (0 until HEIGHT).any { Color.alpha(picture.getPixel(x, it)) > 64 } }
        return ink.indices.filter { ink[it] && (it == 0 || !ink[it - 1]) }.takeLast(3).zipWithNext { a, b -> b - a }
    }

    @Test
    fun threeFullStopsTakeNoLetterSpacing() { // 5 letter spacing, three full stops
        // One font, and several.
        for ((families, text) in listOf("Ascii" to LATIN, "Ascii, Hebrew" to "\u05e9\u05dc$LATIN")) {
            val spaced = view(families, text, 2, spacing = 6f)
            assertSign(spaced, "...", fontOf("Ascii"))
            // A full stop is 11.11 px wide.
            for (step in lastSteps(spaced)) assertTrue("\"$families\": $step px from stop to stop", step in 10..12)
        }
    }

    /** What the core is told, at 2 device pixels per dp and 20 dp. An "…" is 20 dp wide, a full stop 5.55 or 5.95 dp. */
    @Test
    fun theCoreGetsTheWidthOfTheSignThatIsDrawn() {
        val measurer = BakeTextMeasurer(2f)
        fun width(families: String, sign: String) = measurer.signWidth(families, sign, 20f, 400, false, 0)
        assertEquals("Sans, \u2026", 20f, width("Sans", "\u2026"), 0.02f)
        for (families in listOf("Ascii, Second", "File, Second", "No stop, Second")) {
            assertTrue("$families has no \u2026", width(families, "\u2026").isNaN())
        }
        // The default font is asked.
        for (families in listOf("Letters, Second sign", "Letters, Second letters", "Missing", "")) {
            assertTrue("\"$families\" has a \u2026", width(families, "\u2026") > 0f)
        }
        assertEquals("Ascii, ...", 3 * 5.555f, width("Ascii, Second", "..."), 0.05f)
        assertEquals("No stop, ...", 3 * 5.955f, width("No stop, Second", "..."), 0.05f)
    }

    /**
     * A bold and slanted text in a font that has only the regular face, with every value of `font-synthesis`: the core
     * is told the width of the sign that is drawn. "" is the app's default font.
     */
    @Test
    fun theWidthOfTheSignIsTheDrawnOneWithoutSyntheticStyles() {
        val measurer = BakeTextMeasurer(1f)
        val wrong = ArrayList<String>()
        for ((families, sign) in listOf("Sans" to "\u2026", "Ascii, Second" to "...", "" to "\u2026")) {
            for (synthesis in 0..FONT_SYNTHESIS_ALL) for (italic in listOf(false, true)) {
                val view = view(families, LATIN, if (sign == "...") 2 else 1)
                view.applyText(
                    str = LATIN, argb = Color.BLACK, fontSizePx = SIZE, weight = 700, maxLines = 1, textAlign = 0,
                    italic = italic, textOverflow = if (sign == "...") 2 else 1,
                )
                view.applyTextExtras(families, synthesis, "")
                val font = signTypeface(sign, parseCssFamilyList(families), 700, italic, synthesis)
                val drawn = BakeTextLayoutMath.ceilDeviceLayoutUnitDp(view.signAdvance(sign, font), 1f)
                val measured = measurer.signWidth(families, sign, SIZE, 700, italic, 0)
                val row = "\"$families\" synthesis $synthesis italic $italic: measured $measured, drawn $drawn"
                println("SIGN $row")
                if (measured != drawn) wrong += row
            }
        }
        assertEquals("the measured and the drawn width of the sign", emptyList<String>(), wrong)
    }

    private companion object {
        const val SANS = "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"
        const val MEDIUM = "tests/e2e/parity5/fonts/BakeParitySans-Medium.ttf"
        const val HEBREW = "tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf"
        /** It has the letters and the full stop, but no "…". */
        const val NO_SIGN = "native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf"
        const val SIGN = 0x2026
        const val SIZE = 40f
        const val HEIGHT = 200
        /** An H is 29.12 px wide, a "…" 40 px and three full stops 33.3 px. */
        const val WIDTH = 164
        const val LATIN = "HHHHHHHHHH"
        const val WORD = "\u05e9\u05dc\u05d5\u05dd"
        const val HEBREW_LETTER = "[\u05d0-\u05ea]"
    }
}
