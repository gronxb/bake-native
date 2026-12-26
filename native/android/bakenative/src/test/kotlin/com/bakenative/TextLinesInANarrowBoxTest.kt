package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.nextUp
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

/**
 * A text whose first line is exactly as wide as its box, or 0.1 px wider, with more text after it (#514). The text is
 * one string without inline content. A `StaticLayout` takes whole pixels, so a host that breaks such lines itself has
 * to round the box. Rounded down, a word that fits is cut. Rounded up, a line that is too wide stays.
 *
 * Each expected line is Chromium 159.0.8154.6's, measured with `docs/design/narrow-text/lines.cjs` at 1, 2, 2.625
 * and 3, for first lines of 84 to 105 px. There a word is never cut: in a box that is too narrow it sticks out. A line
 * of several words, or of Korean syllables, loses its last part when the box is 2 units of 1/64 device px too narrow.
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
        override fun toString() = "at $density, ${case.name}, font size $sizePx, box $box"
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

    // By the font's widths each text has a size that ends its first line where each of [boxes] does. The letters of
    // [olam] are as wide in either direction. Those of [shalom] kern: measured from left to right, the box is too wide
    // (#1086).
    private val olam = "\u05e2\u05d5\u05dc\u05dd"
    private val shalom = "\u05e9\u05dc\u05d5\u05dd"
    private val hebrewWord = olam + "\u05e2\u05d5\u05dc\u05de\u05d5\u05ea"
    private val syllables = "\uad6d\uaddc".repeat(7)

    // A cut letter has room on a short second line. A full one makes a line more of it.
    private val shortSecond = Case("a word, short second line", latin, word, listOf(word, "text"))
    private val fullSecond = Case("a word, full second line", latin, word, listOf(word, "text" + "i".repeat(15)))
    private val hebrewSecond =
        Case("a Hebrew word, full second line", hebrew, hebrewWord, listOf(hebrewWord, olam + "\u05d5".repeat(9)), rtl = true)
    private val koreanWord =
        Case("7 of 14 Korean syllables", korean, syllables.take(7), listOf(syllables.take(7), syllables.drop(7)), space = "")
    private val exact = listOf(shortSecond, fullSecond, hebrewSecond, koreanWord)

    private val narrowerLines = listOf(
        Case("two words", latin, "some words", listOf("some", "words text")),
        Case("two Hebrew words", hebrew, "$olam $olam", listOf(olam, "$olam \u05e9\u05dc"), rtl = true),
        Case("two Hebrew words that kern", hebrew, "$shalom $shalom", listOf(shalom, "$shalom \u05e9\u05dc"), rtl = true),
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

    /** The width in 1/64 px that the host measures for the first line of [case]. */
    private fun firstLineUnits(case: Case, density: Float, sizePx: Float): Int =
        (measured(density, case.first, sizePx, 0, -1f).first * density * 64f).roundToInt()

    /**
     * The font sizes that make the first line of [case] about 85 to 105 px wide, each with its width in 1/64 px. The
     * library cuts a font size to 1/64 px, so there are no sizes between these. It also cuts the width of each letter
     * and the space of each pair to 1/256 px. So one step makes the line 3 to 9 units wider, and a wanted width has
     * to be looked for: it cannot be computed from the width at another size.
     */
    private fun widths(case: Case, density: Float): List<Pair<Float, Int>> {
        useFont(case.font)
        val steps = 64f * 1000f / (measured(density, case.first, 1000f, 0, -1f).first * density)
        return ((82 * steps).toInt()..(106 * steps).toInt()).map { it / 64f }
            // The core's size is in dp. At 2.625 one size in ten does not come back as it is, four in a row. The next
            // float does, and the library cuts it to the same 1/64 px.
            .map { size -> generateSequence(size) { it.nextUp() }.first { (it / density) * density == it } }
            .map { it to firstLineUnits(case, density, it) }
    }

    /**
     * [case] in a box that is exactly as wide as its first line, less [narrower]. The box ends where one of [boxPx]
     * ends between two pixels, and is the nearest such box of 85 to 105 px. Chromium has the same lines in all of
     * them. No box here is a whole number of steps of 1/8 dp at 2.625: only 84 and 105 px are.
     */
    private fun show(case: Case, density: Float, boxPx: Float, narrower: Float): Shown {
        val wanted = (boxPx * 64f).roundToInt()
        val found = widths(case, density)
            .filter { (_, units) -> units in 85 * 64 until 105 * 64 && (units - wanted) % 64 == 0 }
            .minByOrNull { (_, units) -> abs(units - wanted) }
        assertTrue("SETUP: ${case.name} at $density, a first line that ends as $boxPx px does", found != null)
        val (sizePx, units) = found!!
        return Shown(case, density, sizePx, (units - (narrower * 64f).roundToInt()) / 64f)
    }

    /**
     * [case] at the largest font size whose first line is at least 1/8 px narrower than a box of [boxPx]. At another
     * size the library cuts less off the letters, and the line is up to 1/256 px wider for each letter and pair.
     */
    private fun showWithRoom(case: Case, density: Float, boxPx: Float): Shown {
        val limit = (boxPx * 64f).roundToInt() - 8
        val (sizePx, units) = widths(case, density).last { (_, units) -> units <= limit }
        assertTrue("SETUP: ${case.name} at $density, the room is under 1/2 px: ${boxPx - units / 64f}", units > limit - 24)
        return Shown(case, density, sizePx, boxPx)
    }

    /** Runs [check] for each text, box and density. Its answer is what is wrong. */
    private fun rows(cases: List<Case>, boxes: List<Float>, narrower: Float, check: (Shown) -> List<String>): List<String> =
        rows(cases, boxes, { case, density, box -> show(case, density, box, narrower) }, check)

    private fun rows(
        cases: List<Case>,
        boxes: List<Float>,
        show: (Case, Float, Float) -> Shown,
        check: (Shown) -> List<String>,
    ): List<String> =
        densities.flatMap { (dpi, density) ->
            RuntimeEnvironment.setQualifiers("+${dpi}dpi")
            assertEquals(density, RuntimeEnvironment.getApplication().resources.displayMetrics.density, 0f)
            cases.flatMap { case -> boxes.flatMap { check(show(case, density, it)) } }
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

    // The part after the point is what counts, see [show]: a whole number of pixels, and below, at and above the half.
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

    /** The control: 84 px are whole pixels and whole steps of 1/8 dp at each density, and the line has a little room. */
    @Test
    fun aLineWithRoomInABoxThatNeedsNoRoundingStaysWhole() =
        assertNone(rows(exact, listOf(84f), ::showWithRoom) { notAsMeasured(it) + notAsInChromium(it) })
}
