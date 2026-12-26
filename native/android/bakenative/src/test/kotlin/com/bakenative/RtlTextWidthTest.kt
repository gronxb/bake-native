package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.Layout
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A right-to-left word is as wide as it is drawn (#1086). Measured as if it ran from left to right, its letters are
 * joined and kerned in reverse order: "هرب" then gets half its width. There is a test for each place that asks for a
 * width. Chromium's numbers are those of tests/e2e/parity5/rtl-width-probe.mjs and rtl-place-probe.mjs on
 * keep/1012-break-probe, at 40 px.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RtlTextWidthTest {
    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    private val density get() = RuntimeEnvironment.getApplication().resources.displayMetrics.density

    @Before
    fun parityFonts() {
        assertEquals("SETUP: a device pixel is a CSS pixel", 1f, density)
        for (script in listOf("Arabic", "Hebrew")) {
            BakeTypefaceCache.registerFont("Bake Parity $script", File(fonts, "BakeParity$script-Regular.ttf"))
        }
    }

    @After
    fun systemFont() {
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        BakeTypefaceCache.setDefaultFamily(null)
    }

    /** Texts without a `font-family` are drawn in the font of [script] alone. */
    private fun oneFont(script: String) = BakeTypefaceCache.setDefaultFamily("Bake Parity $script")

    /** The family "Two Files": Latin letters in one file, those of [script] in another. */
    private fun twoFonts(script: String) {
        val letters = if (script == "Arabic") 0x600..0x6ff else 0x590..0x5ff
        // The Hebrew file also has the invisible left-to-right mark.
        val files = listOf("Sans" to listOf(0..0x7f), script to listOf(letters, 0x200e..0x200e))
        BakeFontRegistry.replaceManifestFontFaces(
            files.map { (name, ranges) ->
                BakeFontFaceRule(
                    family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                    italic = false, unicodeRanges = ranges, file = File(fonts, "BakeParity$name-Regular.ttf"),
                    assetPath = null, assets = null, isVariable = false,
                )
            },
        )
    }

    /** Width and height of [text]. [family] is empty for one font. */
    private fun measure(text: String, family: String, width: Float = -1f): Pair<Float, Float> {
        val measurer = BakeTextMeasurer(density)
        val packed = if (family.isEmpty()) {
            measurer.measure(text, SIZE, 400, 0, width)
        } else {
            measurer.measureStyled(family, text, SIZE, 400, false, 0, width, FONT_SYNTHESIS_ALL)
        }
        return Float.fromBits((packed ushr 32).toInt()) to Float.fromBits(packed.toInt())
    }

    private fun view(
        text: String, family: String, width: Int, align: Int = 0, spacing: Float = 0f, decoration: Int = 0, clamp: Int = 0,
    ): BakeText {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = clamp, textAlign = align,
            textDecoration = decoration, textOverflow = if (clamp > 0) 1 else 0, letterSpacingPx = spacing,
        )
        view.applyTextExtras(family, FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, width, HEIGHT)
        return view
    }

    /** For each row of pixels, which columns have ink. */
    private fun ink(view: BakeText): List<BooleanArray> {
        val bitmap = Bitmap.createBitmap(view.width, HEIGHT, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(bitmap))
        return (0 until HEIGHT).map { y -> BooleanArray(view.width) { Color.alpha(bitmap.getPixel(it, y)) > 64 } }
    }

    private fun firstColumn(view: BakeText): Int = ink(view).mapNotNull { row -> row.indexOf(true).takeIf { it >= 0 } }.min()

    private fun lastColumn(view: BakeText): Int = ink(view).maxOf { it.lastIndexOf(true) }

    /** How far the ink of a text stands from its place at the left edge, centered and at the right edge. */
    private fun moved(text: String, family: String, spacing: Float = 0f): List<Int> {
        val left = firstColumn(view(text, family, BOX, spacing = spacing))
        return listOf(CENTER, RIGHT).map { firstColumn(view(text, family, BOX, it, spacing)) - left }
    }

    private fun assertMoved(what: String, width: Float, moved: List<Int>) {
        val expected = listOf((BOX - width) / 2, BOX - width)
        val near = expected.zip(moved).all { (a, b) -> abs(a - b) <= 1.5f }
        assertEquals("$what, a line of $width px in $BOX px, centered and right: $expected", true to moved, near to moved)
    }

    /** The texts whose measured width is not Chromium's. */
    private fun wrongWidths(family: String, texts: Map<String, Float>): List<String> = texts.mapNotNull { (text, chromium) ->
        val width = measure(text, family).first
        if (abs(width - chromium) <= 0.5f) null else "$text is $chromium px wide, measured $width"
    }

    /** `BakeTextLineBreaker.advance`, the core's question. */
    @Test
    fun aTextInOneFontHasChromiumsWidth() {
        oneFont("Arabic")
        val arabic = wrongWidths("", mapOf("هرب" to 78.53f, "بره" to 41.20f, "مرحبا" to 84.17f, "عربية" to 79.89f))
        oneFont("Hebrew")
        val hebrew = wrongWidths("", mapOf("שלום" to 89.09f, "פבי" to 58.73f, "יבס" to 56.56f, "אחד" to 73.45f))
        assertEquals(emptyList<String>(), arabic + hebrew)
    }

    @Test
    fun aTextInTwoFontsHasChromiumsWidth() {
        twoFonts("Arabic")
        val arabic = wrongWidths(
            "Two Files",
            mapOf(
                "هرب هرب" to 166.02f, "HH عربية .H" to 196.31f,
                "مرحبا بالعالم، هذه فقرة عربية قصيرة." to 561.03f,
            ),
        )
        twoFonts("Hebrew")
        val hebrew = wrongWidths("Two Files", mapOf("HH .HH שלום .H" to 283.83f, "שניים" to 93.56f))
        assertEquals(emptyList<String>(), arabic + hebrew)
    }

    /** The two words need 166 px. */
    @Test
    fun twoWordsGetTwoLinesInABoxForOne() {
        twoFonts("Arabic")
        val line = measure("هرب", "Two Files").second
        assertEquals("lines measured", 2, (measure("هرب هرب", "Two Files", 100f).second / line).roundToInt())
        val view = view("هرب هرب", "Two Files", 100)
        ink(view)
        assertEquals("lines drawn", 2, checkNotNull(view.staticLayout).lineCount)
    }

    /** One line in one font, which `BakeText` draws without a layout. */
    @Test
    fun aWordStandsInTheMiddleAndAtTheRightEdge() {
        oneFont("Arabic")
        assertMoved("هرب", 78.53f, moved("هرب", ""))
    }

    @Test
    fun anUnderlineIsAsLongAsItsWord() {
        oneFont("Arabic")
        // This test measures the horizontal extent only. Keep the vertical placement fixed in the JVM,
        // which has no native library. TextLinesPlaceTest checks vertical placement against Chromium.
        val native = BakeDecorationLines.rule
        val rows = try {
            BakeDecorationLines.rule = BakeDecorationLines.Rule { _, _, _, _, _ -> (60L shl 40) or 4L }
            ink(view("هرب", "", BOX, decoration = 1))
        } finally {
            BakeDecorationLines.rule = native
        }
        val longest = rows.maxOf { row ->
            var run = 0
            row.maxOf { inked -> run = if (inked) run + 1 else 0; run }
        }
        assertEquals("the longest line of ink", 78.53f, longest.toFloat(), 1.5f)
    }

    /** Lines with `letter-spacing`. Chromium spaces a word of three letters three times. */
    @Test
    fun spacedLinesStandInTheMiddleAndAtTheRightEdge() {
        oneFont("Hebrew")
        assertMoved("פבי twice", 64.73f, moved("פבי\nפבי", "", spacing = 2f))
    }

    /** As above, in a line with an added place to break before the sign. The font has no space and no stop. */
    @Test
    fun spacedLinesWithASignStandInTheMiddleAndAtTheRightEdge() {
        oneFont("Hebrew")
        val line = "פבי .פבי"
        val view = view("$line\n$line", "", BOX, spacing = 2f)
        ink(view)
        assertEquals("SETUP: added breaks", 2, checkNotNull(view.staticLayout).text.let { text -> text.indices.count { isLineBreakMark(text, it) } })
        // Android's own width, which is Chromium's for the words above.
        assertMoved("$line twice", Layout.getDesiredWidth(line, view.paint), moved("$line\n$line", "", spacing = 2f))
    }

    /** A mark at the start of a text is in the font of the word behind it. It makes the part in the Hebrew font start from left to right, so the host places it. */
    private val marked = "\u200Eפבי H"

    private fun markedInTwoFonts() {
        twoFonts("Hebrew")
        val runs = checkNotNull(BakeFontRegistry.resolve(listOf("Two Files"), 400, false, FONT_SYNTHESIS_ALL, marked)?.runs)
        assertEquals("SETUP: fonts", listOf("\u200Eפבי", " H"), runs.map { marked.substring(it.start, it.end) })
    }

    @Test
    fun aLetterBehindAWordInAnotherFontStandsInItsPlace() {
        markedInTwoFonts()
        // Chromium starts the last letter at 67.70 px.
        val alone = lastColumn(view("H", "Two Files", BOX))
        assertEquals("the last column", 67.70f + alone, lastColumn(view(marked, "Two Files", BOX)).toFloat(), 1.5f)
    }

    @Test
    fun aSpacedLineInTwoFontsStandsInTheMiddleAndAtTheRightEdge() {
        markedInTwoFonts()
        // Chromium gives the invisible mark no spacing.
        assertMoved("a word and H", 106.83f, moved(marked, "Two Files", spacing = 2f))
    }

    /** A cut line keeps every letter that has room beside its `…`. */
    @Test
    fun aCutLosesNoLetterThatFits() {
        oneFont("Hebrew")
        val cut = "יבס\u2026"
        val room = Layout.getDesiredWidth(cut, view(cut, "", BOX).also { ink(it) }.paint) + 2f
        val view = view("יבסיבסיבס", "", room.roundToInt(), clamp = 1)
        ink(view)
        assertEquals("in ${room.roundToInt()} px", cut, checkNotNull(view.staticLayout).text.toString())
    }

    private companion object {
        const val SIZE = 40f
        const val HEIGHT = 200
        const val BOX = 400
        const val CENTER = 1
        const val RIGHT = 2
    }
}
