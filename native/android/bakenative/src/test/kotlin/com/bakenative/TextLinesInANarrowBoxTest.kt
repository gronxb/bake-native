package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val LINE_HEIGHT = 24

/** In units of 1/64 px: less than one for each of the 13 letters. */
private const val LOST = 13

/**
 * A text whose first line is exactly as wide as its box, or 0.1 px wider, with more text after it (#514). The text is
 * one string without inline content. A `StaticLayout` takes whole pixels, so a host that breaks such lines itself has
 * to round the box. Rounded down, a word that fits is cut. Rounded up, a line that is too wide stays.
 *
 * Each expected line is Chromium 159.0.8154.6's, measured with `probes/514/lines.cjs` at 1, 2, 2.625 and 3. There a word
 * is never cut: in a box that is too narrow it sticks out. A line of several words, or of Korean syllables, loses its
 * last part when the box is 2 units of 1/64 device px too narrow.
 *
 * Every `sdk` here has the same native text library, so the rows of API 28 run its Kotlin branches and say nothing
 * about the letter widths of Android 9.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLinesInANarrowBoxTest {
    /** [first] is the part that is as wide as the box. [lines] are those of Chromium in that box. */
    private class Case(
        val name: String,
        val font: String,
        val first: String,
        val lines: List<String>,
        val space: String = " ",
        val rtl: Boolean = false,
    )

    /** One text at one density in a box of [box] device pixels, and what Chromium makes of it. */
    private class Shown(val case: Case, val density: Float, val sizePx: Float, val box: Float) {
        val lines get() = case.lines
        val text = lines.joinToString(case.space)
        override fun toString() = "at $density, ${case.name}, box $box"
    }

    /** What a view of [frame] pixels drew. [own]: the lines its host made. Null when it made none. */
    private class Drawn(val frame: Int, val own: List<String>?, val ink: List<Ink>)

    /** The ink in one line of [LINE_HEIGHT]: how much, and its first and last column. */
    private data class Ink(val amount: Int, val first: Int, val last: Int) {
        fun isLike(other: Ink) = abs(amount - other.amount) <= other.amount / 50 &&
            abs(first - other.first) <= 1 && abs(last - other.last) <= 1
    }

    private val latin = "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"
    private val hebrew = "tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf"
    private val korean = "native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf"

    private val word = "extraordinary"
    private val hebrewWord = "\u05e2\u05d5\u05dc\u05de\u05d5\u05ea\u05e9\u05dc\u05d5\u05dd"
    private val shalom = "\u05e9\u05dc\u05d5\u05dd"
    private val syllables = "\uad6d\uaddc".repeat(7)

    // A cut letter has room on a short second line. A full one makes a line more of it.
    private val shortSecond = Case("a word, short second line", latin, word, listOf(word, "text"))
    private val fullSecond = Case("a word, full second line", latin, word, listOf(word, "text" + "i".repeat(15)))
    private val hebrewSecond =
        Case("a Hebrew word, full second line", hebrew, hebrewWord, listOf(hebrewWord, shalom + "\u05d5".repeat(9)), rtl = true)
    private val koreanWord =
        Case("7 of 14 Korean syllables", korean, syllables.take(7), listOf(syllables.take(7), syllables.drop(7)), space = "")
    private val exact = listOf(shortSecond, fullSecond, hebrewSecond, koreanWord)

    private val narrowerLines = listOf(
        Case("two words", latin, "some words", listOf("some", "words text")),
        Case("two Hebrew words", hebrew, "$shalom $shalom", listOf(shalom, "$shalom \u05e9\u05dc"), rtl = true),
        Case(
            "7 of 14 Korean syllables", korean, syllables.take(7),
            listOf(syllables.take(6), syllables.substring(6, 12), syllables.drop(12)), space = "",
        ),
    )

    private val densities = listOf(160 to 1f, 320 to 2f, 420 to 2.625f, 480 to 3f)

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun useFont(path: String) {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, path) }.first { it.isFile }
        BakeTypefaceCache.registerFont(file.name, file)
        BakeTypefaceCache.setDefaultFamily(file.name)
    }

    /** What the host answers when the core asks for the size of a text: width and height in dp. No limit: -1. */
    private fun measured(density: Float, text: String, sizePx: Float, maxLines: Int, widthDp: Float): Pair<Float, Float> {
        val packed = BakeTextMeasurer(density).measure(text, sizePx / density, 400, maxLines, widthDp)
        return Float.fromBits((packed ushr 32).toInt()) to Float.fromBits(packed.toInt())
    }

    /** The lines the core gets for the text in its box. It gets only their number, as a height. */
    private fun measuredLines(shown: Shown): Int {
        fun height(maxLines: Int, widthDp: Float) = measured(shown.density, shown.text, shown.sizePx, maxLines, widthDp).second
        return (height(0, shown.box / shown.density) / height(1, -1f)).roundToInt()
    }

    /**
     * [case] at the font size that makes its first line [boxPx] wide, less a third of the core's unit of 1/64 px. At that
     * size the library cuts each letter's width down to its own unit, so the host measures the line up to [LOST] narrower.
     * The box is [boxPx] on the core's unit. With [narrower] it is that much narrower than what the host measures.
     */
    private fun show(case: Case, density: Float, boxPx: Float, narrower: Float): Shown {
        useFont(case.font)
        val widthAt1000 = measured(density, case.first, 1000f, 0, -1f).first * density
        val sizePx = (boxPx - 0.005f) / widthAt1000 * 1000f
        val units = (measured(density, case.first, sizePx, 0, -1f).first * density * 64f).roundToInt()
        val boxUnits = ceil(boxPx * 64f).toInt()
        assertTrue("SETUP: ${case.name} at $density, the first line: $units of $boxUnits", units in boxUnits - LOST..boxUnits)
        val room = if (narrower == 0f) boxUnits else units - (narrower * 64f).roundToInt()
        return Shown(case, density, sizePx, room / 64f)
    }

    /** Runs [check] for each text, box and density. Its answer is what is wrong. */
    private fun rows(cases: List<Case>, boxes: List<Float>, narrower: Float, check: (Shown) -> List<String>): List<String> =
        densities.flatMap { (dpi, density) ->
            RuntimeEnvironment.setQualifiers("+${dpi}dpi")
            assertEquals(density, RuntimeEnvironment.getApplication().resources.displayMetrics.density, 0f)
            cases.flatMap { case -> boxes.flatMap { check(show(case, density, it, narrower)) } }
        }

    private fun view(shown: Shown, text: String, maxLines: Int, frame: Int, height: Int) =
        BakeText(RuntimeEnvironment.getApplication()).apply {
            applyText(
                str = text, argb = Color.BLACK, fontSizePx = shown.sizePx, weight = 400, maxLines = maxLines, textAlign = 0,
                direction = if (shown.case.rtl) 1 else 0, lineHeightPx = LINE_HEIGHT.toFloat(), insetRightPx = frame - shown.box,
            )
            applyFrame(0, 0, frame, height)
        }

    private fun ink(draw: (Canvas) -> Unit): List<Ink> {
        // Room for each line that can come, and for letters beside the box.
        val bitmap = Bitmap.createBitmap(220, LINE_HEIGHT * 6, Bitmap.Config.ARGB_8888)
        draw(Canvas(bitmap).apply { translate(60f, 0f) })
        val pixels = IntArray(bitmap.width * LINE_HEIGHT)
        return (0 until bitmap.height / LINE_HEIGHT).map { line ->
            bitmap.getPixels(pixels, 0, bitmap.width, 0, line * LINE_HEIGHT, bitmap.width, LINE_HEIGHT)
            val columns = pixels.indices.filter { Color.alpha(pixels[it]) >= 64 }.map { it % bitmap.width }
            Ink(pixels.sumOf { Color.alpha(it) }, columns.minOrNull() ?: -1, columns.maxOrNull() ?: -1)
        }
    }

    /** The core puts a box between two pixels in a view of the one or the other width, by where it starts. */
    private fun drawn(shown: Shown): List<Drawn> = floor(shown.box).toInt().let { whole ->
        (if (shown.box == whole.toFloat()) listOf(whole) else listOf(whole, whole + 1)).map { frame ->
            val view = view(shown, shown.text, 0, frame, LINE_HEIGHT * measuredLines(shown))
            val ink = ink { view.drawBakeText(it) }
            Drawn(frame, view.staticLayout?.let { sl ->
                (0 until sl.lineCount).map { sl.text.substring(sl.getLineStart(it), sl.getLineEnd(it)).trim() }
            }, ink)
        }
    }

    /** True when [drawn] looks as [lines] do when each is drawn alone. So no letter is missing and none is elsewhere. */
    private fun looksLike(shown: Shown, drawn: Drawn, lines: List<String>): Boolean {
        val alone = ink { canvas ->
            lines.forEachIndexed { i, line ->
                canvas.save()
                canvas.translate(0f, (i * LINE_HEIGHT).toFloat())
                view(shown, line, 1, drawn.frame, LINE_HEIGHT).drawBakeText(canvas)
                canvas.restore()
            }
        }
        assertTrue("SETUP: $shown, each line has ink", alone.take(lines.size).all { it.amount > 0 })
        return drawn.ink.zip(alone).all { (a, b) -> a.isLike(b) }
    }

    /** Rule 1. The core gets a height and no line starts, so their number is all that can be compared here. */
    private fun notAsMeasured(shown: Shown): List<String> {
        val count = measuredLines(shown)
        return drawn(shown).mapNotNull { drawn ->
            val lines = drawn.own ?: shown.lines
            val letters = lines.joinToString("").replace(" ", "") == shown.text.replace(" ", "")
            if (lines.size == count && letters && looksLike(shown, drawn, lines)) null
            else "$shown in a view of ${drawn.frame}: $count lines measured, drawn $lines, each letter once: $letters, ink ${drawn.ink}"
        }
    }

    /** Rule 2, for what is drawn and for what the core gets. */
    private fun notAsInChromium(shown: Shown): List<String> {
        val count = measuredLines(shown)
        val measured = if (count == shown.lines.size) null else "$shown: $count lines measured, Chromium ${shown.lines.size}"
        return listOfNotNull(measured) + drawn(shown).mapNotNull { drawn ->
            if ((drawn.own == null || drawn.own == shown.lines) && looksLike(shown, drawn, shown.lines)) null
            else "$shown in a view of ${drawn.frame}: drawn ${drawn.own}, Chromium ${shown.lines}, ink ${drawn.ink}"
        }
    }

    private fun assertNone(wrong: List<String>) {
        val each = densities.joinToString { (_, d) -> "$d: ${wrong.count { it.startsWith("at $d,") }}" }
        assertTrue("${wrong.size} wrong rows ($each)\n${wrong.joinToString("\n")}", wrong.isEmpty())
    }

    // 90 px is whole, but at 2.625 it is no whole number of 1/8 dp, the steps in which the host rounds a box.
    private val boxes = listOf(90f, 90.4f, 90.5f, 90.6f)

    @Test
    fun theDrawnLinesAreTheMeasuredLines() = assertNone(
        rows(exact, boxes, 0f, ::notAsMeasured) +
            rows(narrowerLines + listOf(fullSecond, hebrewSecond), listOf(90.5f), 0.1f, ::notAsMeasured),
    )

    @Test
    fun aLineAsWideAsItsBoxStaysWhole() = assertNone(rows(exact, boxes, 0f, ::notAsInChromium))

    /** A repair that rounds the box up fails here: 90.4 px then has room for a line of 90.5 px. */
    @Test
    fun aLineALittleWiderThanItsBoxIsBroken() = assertNone(rows(narrowerLines, listOf(90.5f), 0.1f, ::notAsInChromium))

    @Test
    fun aWordALittleWiderThanItsBoxIsNotCut() =
        assertNone(rows(listOf(fullSecond, hebrewSecond), listOf(90.5f), 0.1f, ::notAsInChromium))

    /** The control: 84 px are whole pixels and whole steps of 1/8 dp at each density. */
    @Test
    fun aLineAsWideAsABoxThatNeedsNoRoundingStaysWhole() =
        assertNone(rows(exact, listOf(84f), 0f) { notAsMeasured(it) + notAsInChromium(it) })
}
