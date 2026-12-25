package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.text.Spanned
import android.text.style.UnderlineSpan
import android.view.View
import android.view.View.MeasureSpec
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.applyBatchText
import java.io.File
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A text field draws its value and its placeholder with the fonts of `font-family` (#458). The expected picture has each
 * character in the first font of the list that has it, drawn with the paint of the field itself, so only the choice of the
 * fonts is compared. Its letters stand at the widths that the font files give them, as in Chromium. Only the width of the
 * ink counts: the Korean font of the test is narrower than every other one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [KeyboardMessages::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextFieldFontTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = TemporaryFolder()

    private val turn = turns++
    private val latin = "Field latin $turn"
    private val korean = "Field korean $turn"
    // A copy, like the Korean font: a font whose file is gone is no fallback in the tests that run later.
    private val latinFile by lazy {
        repositoryFile("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf").copyTo(folder.root.resolve("latin.ttf"))
    }
    private val koreanFile by lazy { smallKoreanFont(folder.newFile("korean.ttf")) }
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val host = createPointerTestHost(activity)

    private fun rule(family: String, file: File, ranges: List<IntRange> = emptyList()) = BakeFontFaceRule(
        family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
        unicodeRanges = ranges, file = file, assetPath = null, assets = null, isVariable = false,
    )

    @Before
    fun openBundle() {
        // A font from `registerFont` stays for the whole process, and from Android 10 on every text can fall back to it.
        // Another default font makes the cache forget the files of earlier tests, which are deleted.
        BakeTypefaceCache.setDefaultFamily("Field none $turn")
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(listOf(rule(latin, latinFile), rule(korean, koreanFile)))
    }

    @After
    fun closeBundle() {
        KeyboardMessages.keyboard = null
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
    }

    private fun field(families: String, multiline: Boolean = false) =
        BakeTextInput(activity, multiline).also { style(it, families) }

    /** What the core sends: the style with the first family, then the whole list. A field gets its text on another way. */
    private fun style(
        view: View, families: String, text: String = "", lineHeight: Float = 0f,
        weight: Int = 400, italic: Int = 0, synthesis: Int = FONT_SYNTHESIS_ALL,
    ) {
        val run = fontRun(text, parseCssFamilyList(families).firstOrNull().orEmpty(), weight = weight)
            .copy(lineHeight = lineHeight, italic = italic)
        host.applyBatchText(view, DecodedTextRuns(runs = listOf(run)))
        // The native code finds this method by its name.
        BakeViewHost::class.java.getDeclaredMethod(
            "applyTextExtras", View::class.java, String::class.java, Int::class.java, String::class.java, Int::class.java,
            Float::class.java,
        ).apply { isAccessible = true }.invoke(host, view, families, synthesis, "", 0, Float.NaN)
    }

    /** From the first to the last column with ink. */
    private fun inkWidth(view: View): Int = inkWidth(picture(view))

    private fun picture(view: View): Bitmap {
        val exactly = { size: Int -> MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY) }
        view.measure(exactly(WIDTH), exactly(HEIGHT))
        view.layout(0, 0, WIDTH, HEIGHT)
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        return bitmap
    }

    private fun Bitmap.pixels() = IntArray(WIDTH * HEIGHT).also { getPixels(it, 0, WIDTH, 0, 0, WIDTH, HEIGHT) }.toList()

    private fun inkWidth(bitmap: Bitmap): Int {
        val columns = (0 until WIDTH).filter { x -> (0 until HEIGHT).any { y -> Color.alpha(bitmap.getPixel(x, y)) > 64 } }
        return if (columns.isEmpty()) 0 else columns.last() - columns.first() + 1
    }

    /** Without the line that Android draws under the open part. It is as wide as the letter with its sides, not as its ink. */
    private fun inkWidthWithoutUnderline(field: BakeTextInput): Int {
        val text = field.text!!
        val lines = text.getSpans(0, text.length, UnderlineSpan::class.java).map { it to (text.getSpanStart(it)..text.getSpanEnd(it)) }
        val flags = lines.map { text.getSpanFlags(it.first) }
        lines.forEach { text.removeSpan(it.first) }
        return inkWidth(field).also {
            lines.forEachIndexed { i, (span, at) -> text.setSpan(span, at.first, at.last, flags[i]) }
        }
    }

    /** A font file of the test and the width it gives each character it may draw: `hmtx` units of [unitsPerEm]. */
    private class Face(val typeface: Typeface, private val unitsPerEm: Int, private val units: Map<Char, Int>) {
        fun has(char: Char) = char in units

        /** Null when the system's font draws a character. */
        fun width(text: String, size: Float): Float? =
            if (text.all(::has)) text.sumOf { units.getValue(it) } * size / unitsPerEm else null
    }

    private val faces by lazy {
        mutableMapOf(
            latin to Face(Typeface.createFromFile(latinFile), 2048, mapOf(' ' to 576, 'H' to 1522, 'I' to 550)),
            korean to Face(Typeface.createFromFile(koreanFile), 4096, CORPUS_UNITS),
        )
    }

    /** The ink of [text] in the fonts of [families], drawn with the size and the settings of [paint]. */
    private fun expectedWidth(families: String, text: String, paint: Paint): Int {
        val list = families.split(", ").mapNotNull { faces[it] }
        return drawnWidth(text, paint) { i -> list.firstOrNull { it.has(text[i]) } ?: list.firstOrNull() }
    }

    /** The ink of [text] with each character in the font of [faceAt]. Null is the system's font. */
    private fun drawnWidth(text: String, paint: Paint, faceAt: (Int) -> Face?): Int {
        val pen = Paint(paint).apply { color = Color.BLACK }
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        var from = 0
        for (line in text.split("\n")) {
            var x = 16f
            var start = 0
            while (start < line.length) {
                val face = faceAt(from + start)
                var end = start + 1
                while (end < line.length && faceAt(from + end) === face) end++
                val part = line.substring(start, end)
                pen.typeface = face?.typeface ?: Typeface.DEFAULT
                canvas.drawText(part, x, HEIGHT / 2f, pen)
                val width = face?.width(part, pen.textSize)
                x += width ?: pen.getRunAdvance(part, 0, part.length, 0, part.length, false, part.length)
                start = end
            }
            from += line.length + 1
        }
        return inkWidth(bitmap)
    }

    private fun assertDrawnInItsFonts(what: String, families: String, text: String, field: BakeTextInput) {
        val expected = expectedWidth(families, text, field.paint)
        val actual = inkWidthWithoutUnderline(field)
        assertTrue("$what is $actual px wide, in its fonts it is $expected px", abs(actual - expected) <= 1)
    }

    private fun value(families: String, value: String) = field(families).apply { applyControlValue(value, false) }

    private fun placeholder(families: String, placeholder: String) = field(families).apply {
        setHintTextColor(Color.BLACK)
        applyPlaceholder(placeholder)
    }

    /** The control of the tests below: another font gives another width. */
    @Test
    fun theFontsAreToldApart() {
        val paint = field(latin).paint
        val own = expectedWidth("$latin, $korean", MIXED, paint)
        for (other in listOf(latin, korean, "")) {
            val width = expectedWidth(other, MIXED, paint)
            assertTrue("$MIXED is $own px in both fonts and $width px in \"$other\"", abs(own - width) > 5)
        }
    }

    /** A second control, with the smallest fault: one character in the other font is outside the tolerance of 1 px. */
    @Test
    fun oneCharacterInTheOtherFontIsSeen() {
        val paint = field(latin).paint
        val (first, second) = listOf(latin, korean).map(faces::getValue)
        fun right(i: Int) = if (first.has(SPACED[i])) first else second
        val own = drawnWidth(SPACED, paint, ::right)
        for (wrong in SPACED.indices) {
            val width = drawnWidth(SPACED, paint) { i -> if ((i == wrong) == (right(i) === first)) second else first }
            assertTrue("$SPACED is $own px, and $width px with character $wrong in the other font", abs(own - width) > 1)
        }
    }

    @Test
    fun theValueTakesTheFontsOfTheList() {
        for (text in listOf("HI", "국규", MIXED, SPACED)) {
            assertDrawnInItsFonts(text, "$latin, $korean", text, value("$latin, $korean", text))
        }
    }

    @Test
    fun thePlaceholderTakesTheFontsOfTheList() {
        for (text in listOf("HI", "국규", MIXED, SPACED)) {
            assertDrawnInItsFonts(text, "$latin, $korean", text, placeholder("$latin, $korean", text))
        }
    }

    /**
     * CSS Fonts 4, `font-synthesis`, in a bold and italic field whose two files are regular and upright. The same field
     * gets each value, and every part is drawn in the font that the field gave it. The other values are the control:
     * they allow a false bold, a false slant or both, so the check of `none` can fail.
     */
    @Test
    fun aSecondFontIsBoldAndSlantedOnlyWhenTheStyleAllowsIt() {
        val (first, second) = listOf("Field latin app $turn" to latinFile, "Field korean app $turn" to koreanFile)
            .map { (family, file) -> family.also { BakeTypefaceCache.registerFont(it, file) } }
        for (families in listOf("$latin, $korean", "$first, $second")) {
            for ((what, field) in listOf("value" to value(families, MIXED), "placeholder" to placeholder(families, MIXED))) {
                val upright = picture(field).pixels()
                for (synthesis in listOf(FONT_SYNTHESIS_ALL, 0, FONT_SYNTHESIS_WEIGHT, FONT_SYNTHESIS_STYLE, 0)) {
                    style(field, families, weight = 700, italic = 1, synthesis = synthesis)
                    val text = if (what == "value") field.text!! else field.hint
                    for ((part, file) in listOf("HI " to latinFile, "국규" to koreanFile)) {
                        val at = "$what in \"$families\", font-synthesis $synthesis, \"$part\""
                        val font = fontOf(field, text, text.indexOf(part), part.length)
                        val real = drawn(part, Typeface.createFromFile(file))
                        val found = drawn(part, font)
                        val bold = ink(found) > ink(real) * 1.05
                        val slanted = lean(found) - lean(real) > 1.5
                        assertEquals("$at: false bold", synthesis and FONT_SYNTHESIS_WEIGHT != 0, bold)
                        assertEquals("$at: false slant", synthesis and FONT_SYNTHESIS_STYLE != 0, slanted)
                        assertEquals("$at: the letters of the file", synthesis == 0, found == real)
                    }
                    assertEquals("$what in \"$families\", font-synthesis $synthesis: as regular and upright",
                        synthesis == 0, picture(field).pixels() == upright)
                }
            }
        }
    }

    /** The one font that draws the part of [text] in [field]. */
    private fun fontOf(field: BakeTextInput, text: CharSequence, start: Int, length: Int): Typeface =
        (start until start + length).map { i ->
            (text as? Spanned)?.getSpans(i, i + 1, BakeFieldFontSpan::class.java)?.singleOrNull()?.typeface ?: field.typeface
        }.distinct().single()

    private fun drawn(text: String, typeface: Typeface): List<Int> {
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 60f; this.typeface = typeface }
        Canvas(bitmap).drawText(text, 20f, 100f, paint)
        return bitmap.pixels()
    }

    private fun ink(pixels: List<Int>) = pixels.sumOf { it ushr 24 }

    /** How far the upper half of the ink stands to the right of the lower half, in pixels. */
    private fun lean(pixels: List<Int>): Double {
        val rows = pixels.chunked(WIDTH).filter { row -> row.any { it != 0 } }
        fun middle(part: List<List<Int>>) =
            part.sumOf { row -> row.withIndex().sumOf { (x, pixel) -> x.toLong() * (pixel ushr 24) } }.toDouble() / part.sumOf { ink(it) }
        return middle(rows.take(rows.size / 2)) - middle(rows.takeLast(rows.size / 2))
    }

    /** `unicode-range` keeps a character from a font that has it. */
    @Test
    fun aFontDrawsOnlyItsUnicodeRange() {
        val wide = "Field wide $turn"
        val wideFile = repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf")
        BakeFontRegistry.replaceManifestFontFaces(listOf(rule(wide, wideFile, listOf(0x0..0x24f)), rule(korean, koreanFile)))
        faces[wide] = Face(Typeface.createFromFile(wideFile), 2048, CORPUS_UNITS.filterKeys { it.code <= 0x24f })
        assertDrawnInItsFonts("value", "$wide, $korean", MIXED, value("$wide, $korean", MIXED))
        assertDrawnInItsFonts("placeholder", "$wide, $korean", MIXED, placeholder("$wide, $korean", MIXED))
    }

    /** The value and the placeholder are there first, and then the list changes. */
    @Test
    fun anotherFamilyIsUsedAtOnce() {
        val value = value(latin, MIXED)
        val placeholder = placeholder(latin, MIXED)
        for (families in listOf("$latin, $korean", korean, "$latin, $korean", "", latin)) {
            style(value, families)
            style(placeholder, families)
            assertDrawnInItsFonts("the value in \"$families\"", families, MIXED, value)
            assertDrawnInItsFonts("the placeholder in \"$families\"", families, MIXED, placeholder)
        }
    }

    /** The core sends the same style again after a new font. */
    @Test
    fun aFontThatComesLaterIsUsed() {
        val late = "Field late $turn"
        val families = "$latin, $late"
        val value = value(families, MIXED)
        val placeholder = placeholder(families, MIXED)
        val before = inkWidth(value)
        BakeTypefaceCache.registerFont(late, koreanFile)
        faces[late] = faces.getValue(korean)
        style(value, families)
        style(placeholder, families)
        assertDrawnInItsFonts("the value", families, MIXED, value)
        assertDrawnInItsFonts("the placeholder", families, MIXED, placeholder)
        assertTrue("SETUP: the late font is seen", abs(before - inkWidth(value)) > 5)
    }

    /** Each key can add a character to a part, begin a new part, or join two. */
    @Test
    fun typingKeepsEachCharacterInItsFont() {
        val families = "$latin, $korean"
        for (multiline in listOf(false, true)) {
            val field = field(families, multiline)
            val keyboard = field.onCreateInputConnection(EditorInfo())!!
            var typed = ""
            for (key in listOf("H", "국", "규", "I", " ", "국")) {
                keyboard.commitText(key, 1)
                typed += key
                assertDrawnInItsFonts("typed $typed", families, typed, field)
            }
            // In the middle: 국 between H and 국, then out again with the H.
            field.setSelection(1)
            keyboard.commitText("규", 1)
            assertDrawnInItsFonts("one put in", families, "H규국규I 국", field)
            keyboard.deleteSurroundingText(2, 0)
            assertDrawnInItsFonts("two taken out", families, "국규I 국", field)
        }
    }

    @Test
    fun theLinesOfATextAreaKeepTheirFontsWhenTheyAreSplitAndJoined() {
        val families = "$latin, $korean"
        val area = field(families, multiline = true)
        val keyboard = area.onCreateInputConnection(EditorInfo())!!
        keyboard.commitText("국규국규", 1)
        area.setSelection(2)
        keyboard.commitText("\n", 1)
        assertDrawnInItsFonts("two lines", families, "국규\n국규", area)
        keyboard.commitText("I", 1)
        assertDrawnInItsFonts("a letter in the second line", families, "국규\nI국규", area)
        keyboard.deleteSurroundingText(2, 0)
        assertDrawnInItsFonts("one line again", families, "국규국규", area)
    }

    /** The lines have the height of the first font, whatever fonts are in them, as in a text. */
    @Test
    fun aSecondFontDoesNotMoveTheLines() {
        for (lineHeight in listOf(0f, 40f)) {
            val tops = listOf("HI\nHI\nHI", "HI\n국\nH국").map { text ->
                val area = BakeTextInput(activity, multiline = true)
                style(area, "$latin, $korean", lineHeight = lineHeight)
                area.applyControlValue(text, false)
                inkWidth(area)
                (0..area.lineCount).map { area.layout.getLineTop(it) }
            }
            assertEquals("tops at a line-height of $lineHeight", tops[0], tops[1])
        }
    }

    /** The dots of a password are not the characters of the value. */
    @Test
    fun aPasswordShowsTheSameDotsForEveryCharacter() {
        val (letters, syllables) = listOf("HIH", "국규국").map { value ->
            field("$latin, $korean").apply {
                applySecureTextEntry(true)
                applyControlValue(value, false)
            }
        }
        assertTrue("SETUP: dots", inkWidth(letters) > 0)
        assertEquals(inkWidth(letters), inkWidth(syllables))
    }

    /**
     * 한 in its steps, back and again. The test font has 한 but not ㅎ and 하, so each step changes the font inside the
     * open syllable. The keyboard must hear of no end of the composition and of no restart.
     */
    @Test
    fun anOpenSyllableStaysOpenWhenItsFontChanges() {
        for (before in listOf("", "HI ", "국")) {
            val field = field("$latin, $korean")
            field.applyControlValue(before, false)
            val listener = KoreanTestKeyboard(field)
            val keyboard = field.onCreateInputConnection(EditorInfo())!!
            fun compose(text: String) {
                if (Build.VERSION.SDK_INT >= 33) keyboard.setComposingText(text, 1, null) else keyboard.setComposingText(text, 1)
            }
            fun check(value: String, composed: IntRange?) {
                val text = field.text!!
                val open = BaseInputConnection.getComposingSpanStart(text)..BaseInputConnection.getComposingSpanEnd(text)
                val expected = "$value caret=${value.length} composed=${composed ?: -1..-1}"
                assertEquals(expected, "$text caret=${field.selectionStart} composed=$open")
                assertDrawnInItsFonts(value, "$latin, $korean", value, field)
            }
            val at = before.length
            listener.told.clear()
            for (step in listOf("ㅎ", "하", "한", "하", "ㅎ", "하", "한")) {
                compose(step)
                check(before + step, at..at + 1)
            }
            val ended = listener.told.filter { it == "restart" || it.endsWith("-1..-1") }
            assertEquals("the keyboard was told: ${listener.told}", emptyList<String>(), ended)
            keyboard.commitText("한", 1)
            check(before + "한", null)
            compose("국")
            check(before + "한국", at + 1..at + 2)
            // Backspace on the last letter of a syllable takes the syllable away.
            compose("")
            keyboard.finishComposingText()
            check(before + "한", null)
        }
    }

    private companion object {
        const val WIDTH = 400
        const val HEIGHT = 160
        const val MIXED = "HI 국규"
        const val SPACED = "국 HI 규"

        /** Of BakeCorpusSans-Regular.ttf. The Korean font of the test has the same with twice the units per em. */
        val CORPUS_UNITS = mapOf(' ' to 459, 'H' to 1491, 'I' to 600, '국' to 1884, '규' to 1884, '한' to 1884)
        var turns = 0
    }
}
