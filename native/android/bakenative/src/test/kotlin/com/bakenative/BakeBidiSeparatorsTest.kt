package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.text.Bidi
import java.util.Random
import kotlin.math.ceil
import kotlin.math.roundToInt

private const val SHALOM = "\u05e9\u05dc\u05d5\u05dd"
private const val OLAM = "\u05e2\u05d5\u05dc\u05dd"

/** Characters that end a paragraph for Unicode, but not a line for Android. A crash while drawing ends the host app. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeBidiSeparatorsTest {
    private val separators = listOf("\r", "\n", "\r\n", "\n\n", "\r\r", "\u2029", "\u2028", "\u0085", "\u001c", "\u001d", "\u001e", "\u001f", "\u000b", "\u000c")

    private fun view(text: String, width: Int, rtl: Boolean, fontRuns: Boolean, clamp: Int = 0): BakeText {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(text, Color.BLACK, 40f, 400, clamp, if (clamp > 0) 1 else 0, direction = if (rtl) 1 else 0)
        view.layout(0, 0, width, 400)
        view.refreshFontIfNeeded()
        if (fontRuns && text.length > 1) {
            val middle = text.length / 2
            view.resolvedRuns = listOf(BakeFontRun(0, middle, Typeface.SERIF), BakeFontRun(middle, text.length, Typeface.DEFAULT))
        }
        view.layoutDirty = true
        view.directMeasuredWidthPx = -1
        return view
    }

    private fun shown(text: String) = text.map { if (it in ' '..'~') it.toString() else "\\u%04x".format(it.code) }.joinToString("")

    /** Draws and measures [text] in every way, and checks that a line has each of its characters once. */
    private fun check(text: String, widths: List<Int>, failures: MutableList<String>) {
        for (width in widths) for (rtl in listOf(false, true)) for (fontRuns in listOf(false, true)) for (clamp in listOf(0, 2)) {
            runCatching {
                val view = view(text, width, rtl, fontRuns, clamp)
                view.drawBakeText(Canvas(Bitmap.createBitmap(width, 400, Bitmap.Config.ARGB_8888)))
                view.directVisual?.let { assertCovered(it, 0, text.length) }
                val layout = view.staticLayout
                view.visualLines?.forEachIndexed { line, parts ->
                    if (parts == null) return@forEachIndexed
                    val start = layout!!.getLineStart(line)
                    var end = layout.getLineEnd(line)
                    while (end > start && (layout.text[end - 1] == '\n' || layout.text[end - 1] == '\r')) end--
                    assertCovered(parts, start, end)
                }
                BakeTextMeasurer(1f).measureFace(text, 40f, Typeface.DEFAULT, clamp, width.toFloat())
            }.onFailure { failures += "${shown(text)} width=$width rtl=$rtl fontRuns=$fontRuns clamp=$clamp: $it" }
        }
    }

    /** The characters of [parts] from left to right. */
    private fun characters(parts: List<BakeVisualRun>): List<Int> =
        parts.flatMap { if (it.rtl) (it.start until it.end).reversed() else (it.start until it.end).toList() }

    private fun assertCovered(parts: List<BakeVisualRun>, start: Int, end: Int) =
        assertEquals((start until end).toList(), parts.flatMap { it.start until it.end }.sorted())

    @Test
    fun noSeparatorStopsTheDrawing() {
        val failures = mutableListOf<String>()
        for (s in separators) for (text in listOf(
            "$SHALOM${s}abc", "abc$s$SHALOM", "$SHALOM$s$OLAM", "$s$SHALOM", "$SHALOM$s", "$s$SHALOM$s", "$SHALOM$s$s$OLAM b", s,
        )) check(text, listOf(1000, 120), failures)
        assertEquals("${failures.size} failures, the first ones", emptyList<String>(), failures.take(12))
    }

    /** The characters from left to right in a left-to-right paragraph, read in Chromium 159.0.8154.6 (`white-space: pre-wrap`). */
    @Test
    fun theOrderIsTheOneOfChromium() {
        fun order(text: String): List<Int> =
            characters(visualRuns(BakeLevels(text), 0, text.length, listOf(BakeFontRun(0, text.length, Typeface.DEFAULT)))!!)
                .filter { text[it] != '\r' } // Chromium gives it no width, so its place cannot be seen.
        for (s in listOf("\u2029", "\u0085", "\u001c", "\u001e")) {
            assertEquals(shown(s), listOf(3, 2, 1, 0, 4, 5, 6, 7), order("$SHALOM${s}abc"))
            assertEquals(shown(s), listOf(3, 2, 1, 0, 4, 8, 7, 6, 5), order("$SHALOM$s$OLAM"))
        }
        assertEquals(listOf(3, 2, 1, 0, 5, 6, 7), order("$SHALOM\rabc"))
        assertEquals(listOf(8, 7, 6, 5, 3, 2, 1, 0), order("$SHALOM\r$OLAM"))
        assertEquals(listOf(8, 7, 6, 5, 4, 3, 2, 1, 0), order("$SHALOM\u2028$OLAM"))
        assertEquals(listOf(4, 3, 2, 1), order("\r$SHALOM"))
        assertEquals(listOf(0, 4, 3, 2, 1, 5, 6), order("\u2029$SHALOM a"))
        assertEquals(listOf(3, 2, 1, 0, 4, 5, 6), order("$SHALOM a\u2029"))
    }

    /**
     * The measuring counts a line at a lone carriage return and the drawing does not. The box may be too high for
     * that, never too low or too narrow: at its measured width the text needs no more lines than were measured.
     */
    @Test
    fun aCarriageReturnFitsItsMeasuredBox() {
        val failures = mutableListOf<String>()
        val one = height("x", -1f)
        for (text in listOf("abc\rdef", "a\rlonger text", "longer text\ra", "a\rb\rc d", "\rabc", "abc\r", "a\r\rb", "$SHALOM\r$OLAM", "$SHALOM\rabc", "abc 12\r$SHALOM $OLAM", "\r$SHALOM")) {
            for (width in listOf(-1f, 1000f, 90f)) for (rtl in listOf(false, true)) {
                val measured = BakeTextMeasurer(1f).measureFace(text, 40f, Typeface.DEFAULT, 0, width)
                val lines = (Float.fromBits(measured.toInt()) / one).roundToInt()
                val box = ceil(Float.fromBits((measured ushr 32).toInt())).toInt()
                val view = view(text, box, rtl, fontRuns = false)
                view.drawBakeText(Canvas(Bitmap.createBitmap(box, 400, Bitmap.Config.ARGB_8888)))
                val layout = view.staticLayout
                val drawn = layout?.lineCount ?: 1
                val widest = (0 until (layout?.lineCount ?: 0)).maxOfOrNull { layout!!.getLineWidth(it) } ?: 0f
                println("CR sdk=${android.os.Build.VERSION.SDK_INT} ${shown(text)} width=$width rtl=$rtl measured=$lines drawn=$drawn box=$box widest=$widest")
                if (drawn > lines || widest > box + 1f) failures += "${shown(text)} width=$width rtl=$rtl: $drawn lines drawn, $lines measured, $widest px in $box"
            }
        }
        assertEquals(emptyList<String>(), failures)
    }

    private fun height(text: String, width: Float) = Float.fromBits(BakeTextMeasurer(1f).measureFace(text, 40f, Typeface.DEFAULT, 0, width).toInt())

    private val alphabet = listOf(
        SHALOM, OLAM, "\u0633\u0644\u0627\u0645", "\u0660\u0661", "abc", "Wi", "120", "7.5%", " ", "  ", "\t", "(", ")", "[", "]", ".", ",", "-", "\u2026",
        "\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069", "\u200b", "\u200d",
        "\ud83d\ude00", "\ud83a\udd00", "\ud55c\uae00",
    )

    private fun randomText(random: Random, from: List<String>) = buildString { repeat(1 + random.nextInt(12)) { append(from[random.nextInt(from.size)]) } }

    @Test
    fun noRandomTextStopsTheDrawing() {
        val random = Random(488)
        val failures = mutableListOf<String>()
        repeat(250) { check(randomText(random, alphabet + separators), listOf(1000, 40 + random.nextInt(300)), failures) }
        assertEquals("${failures.size} failures, the first ones", emptyList<String>(), failures.take(12))
    }

    /** Within one paragraph a line has the levels and the order that Bidi itself gives a line. */
    @Test
    fun aLineOfOneParagraphIsTheLineOfBidi() {
        val random = Random(9)
        var mixed = 0
        repeat(3000) {
            val text = randomText(random, alphabet)
            val start = random.nextInt(text.length)
            val end = start + 1 + random.nextInt(text.length - start)
            // A line never starts or ends inside a character.
            if (listOf(start, end).any { it < text.length && Character.isLowSurrogate(text[it]) }) return@repeat
            val line = Bidi(text, Bidi.DIRECTION_LEFT_TO_RIGHT).createLineBidi(start, end)
            val expected = ByteArray(end - start) { line.getLevelAt(it).toByte() }
            val order = Array<Any>(end - start) { start + it }
            Bidi.reorderVisually(expected, 0, order, 0, order.size)
            val levels = BakeLevels(text)
            val name = "${shown(text)} $start..$end"
            val parts = visualRuns(levels, start, end, listOf(BakeFontRun(0, text.length, Typeface.DEFAULT)))
            assertEquals(name, order.toList(), parts?.let(::characters) ?: (start until end).toList())
            // For a line in one direction Bidi gives the lowest level of that direction, whatever the depth.
            if (expected.any { it.toInt() and 1 != 0 } && expected.any { it.toInt() and 1 == 0 }) {
                assertEquals(name, expected.toList(), levels.line(start, end)!!.toList())
                mixed++
            }
        }
        assertTrue("only $mixed lines had both directions", mixed > 500)
    }
}
