package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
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
 * A text field draws its value and its placeholder with the fonts of `font-family`, as a text does (#458). So the
 * expected picture is the one of a `<Text>` with the same style. Only the width of the ink is compared: the Korean font of
 * the test is narrower than every other one.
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
    private val latinFile = repositoryFile("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf")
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
    private fun style(view: View, families: String, text: String = "", lineHeight: Float = 0f) {
        val run = fontRun(text, parseCssFamilyList(families).firstOrNull().orEmpty()).copy(lineHeight = lineHeight)
        host.applyBatchText(view, DecodedTextRuns(runs = listOf(run)))
        // The native code finds this method by its name.
        BakeViewHost::class.java.getDeclaredMethod(
            "applyTextExtras", View::class.java, String::class.java, Int::class.java, String::class.java, Int::class.java,
            Float::class.java,
        ).apply { isAccessible = true }.invoke(host, view, families, FONT_SYNTHESIS_ALL, "", 0, Float.NaN)
    }

    /** From the first to the last column with ink. */
    private fun inkWidth(view: View): Int {
        val exactly = { size: Int -> MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY) }
        view.measure(exactly(WIDTH), exactly(HEIGHT))
        view.layout(0, 0, WIDTH, HEIGHT)
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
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

    private fun textWidth(families: String, text: String) =
        inkWidth(host.createView(VIEW_KIND_TEXT).also { style(it, families, text) })

    private fun assertDrawnAsText(what: String, families: String, text: String, field: BakeTextInput) {
        val expected = textWidth(families, text)
        val actual = inkWidthWithoutUnderline(field)
        assertTrue("$what is $actual px wide, the same text is $expected px", abs(actual - expected) <= 1)
    }

    private fun value(families: String, value: String) = field(families).apply { applyControlValue(value, false) }

    private fun placeholder(families: String, placeholder: String) = field(families).apply {
        setHintTextColor(Color.BLACK)
        applyPlaceholder(placeholder)
    }

    /** The control of the tests below: another font gives another width. */
    @Test
    fun theFontsAreToldApart() {
        val own = textWidth("$latin, $korean", MIXED)
        for (other in listOf(latin, korean, "")) {
            val width = textWidth(other, MIXED)
            assertTrue("$MIXED is $own px in both fonts and $width px in \"$other\"", abs(own - width) > 5)
        }
    }

    @Test
    fun theValueTakesTheFontsOfTheList() {
        for (text in listOf("HI", "국규", MIXED, "국 HI 규")) {
            assertDrawnAsText(text, "$latin, $korean", text, value("$latin, $korean", text))
        }
    }

    @Test
    fun thePlaceholderTakesTheFontsOfTheList() {
        for (text in listOf("HI", "국규", MIXED, "국 HI 규")) {
            assertDrawnAsText(text, "$latin, $korean", text, placeholder("$latin, $korean", text))
        }
    }

    /** `unicode-range` keeps a character from a font that has it. */
    @Test
    fun aFontDrawsOnlyItsUnicodeRange() {
        val wide = "Field wide $turn"
        val wideFile = repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf")
        BakeFontRegistry.replaceManifestFontFaces(listOf(rule(wide, wideFile, listOf(0x0..0x24f)), rule(korean, koreanFile)))
        assertDrawnAsText("value", "$wide, $korean", MIXED, value("$wide, $korean", MIXED))
        assertDrawnAsText("placeholder", "$wide, $korean", MIXED, placeholder("$wide, $korean", MIXED))
    }

    /** The value and the placeholder are there first, and then the list changes. */
    @Test
    fun anotherFamilyIsUsedAtOnce() {
        val value = value(latin, MIXED)
        val placeholder = placeholder(latin, MIXED)
        for (families in listOf("$latin, $korean", korean, "$latin, $korean", "", latin)) {
            style(value, families)
            style(placeholder, families)
            assertDrawnAsText("the value in \"$families\"", families, MIXED, value)
            assertDrawnAsText("the placeholder in \"$families\"", families, MIXED, placeholder)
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
        style(value, families)
        style(placeholder, families)
        assertDrawnAsText("the value", families, MIXED, value)
        assertDrawnAsText("the placeholder", families, MIXED, placeholder)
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
                assertDrawnAsText("typed $typed", families, typed, field)
            }
            // In the middle: 국 between H and 국, then out again with the H.
            field.setSelection(1)
            keyboard.commitText("규", 1)
            assertDrawnAsText("one put in", families, "H규국규I 국", field)
            keyboard.deleteSurroundingText(2, 0)
            assertDrawnAsText("two taken out", families, "국규I 국", field)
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
        assertDrawnAsText("two lines", families, "국규\n국규", area)
        keyboard.commitText("I", 1)
        assertDrawnAsText("a letter in the second line", families, "국규\nI국규", area)
        keyboard.deleteSurroundingText(2, 0)
        assertDrawnAsText("one line again", families, "국규국규", area)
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
                assertDrawnAsText(value, "$latin, $korean", value, field)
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
        var turns = 0
    }
}
