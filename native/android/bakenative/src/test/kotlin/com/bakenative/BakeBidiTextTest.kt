package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.TextPaint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil

private const val SHALOM = "\u05e9\u05dc\u05d5\u05dd"
private const val LETTERS = "\u05d0\u05d1\u05d2\u05d3\u05d4"
/** Closer than this is the same drawing. Reversing "abc", the smallest change here, moves the ink 0.9 px. */
private const val SAME_PX = 0.5
private const val OLAM = "\u05e2\u05d5\u05dc\u05dd"

/**
 * Lines that mix Hebrew with Latin text, digits and punctuation: their width and the order of their words.
 *
 * The expected order is the one of Chromium 159.0.8154.6 (headless, Windows). It was read there from a `<div dir>`
 * with the same text in Bake Parity Hebrew: the box of each character from `Range.getBoundingClientRect()`, sorted
 * from left to right, and the words read again in the screenshot. It is also what UAX #9 gives by hand.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeBidiTextTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val host = createPointerTestHost(activity)
    private val face: Typeface = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf") }.first { it.isFile }
        .let { Typeface.createFromFile(it) }

    /**
     * [parts] are the words and spaces of [text] as they stand on the screen, from left to right. Brackets are
     * written as they look, so a mirrored one is already turned.
     */
    private class Case(val text: String, val rtl: Boolean, vararg val parts: String)

    private val cases = listOf(
        Case("$SHALOM RTL 120", false, SHALOM, " RTL 120"),
        Case("$LETTERS WWWW 888", false, LETTERS, " WWWW 888"),
        Case("$SHALOM RTL 120", true, "RTL 120", " ", SHALOM),
        Case("$SHALOM 120 $OLAM", false, OLAM, " ", "120", " ", SHALOM),
        Case("$SHALOM 120 $OLAM", true, OLAM, " ", "120", " ", SHALOM),
        Case("abc $SHALOM 120", false, "abc ", "120", " ", SHALOM),
        Case("abc $SHALOM 120", true, "120", " ", SHALOM, " ", "abc"),
        Case("$SHALOM abc $OLAM", false, SHALOM, " abc ", OLAM),
        Case("$SHALOM abc $OLAM", true, OLAM, " ", "abc", " ", SHALOM),
        Case("120 items new", false, "120 items new"),
        Case("120 items new", true, "items new", " ", "120"),
        Case("(new) items 120.", false, "(new) items 120."),
        Case("(new) items 120.", true, ".", "items 120", " ", "(", "new", ")"),
        Case("- 120 items", false, "- 120 items"),
        Case("- 120 items", true, "items", " ", "120", " ", "-"),
    )

    private fun view(text: String, rtl: Boolean): BakeText {
        val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
        view.applyText(text, Color.BLACK, 40f, 400, 0, 0, direction = if (rtl) 1 else 0)
        view.layout(0, 0, WIDTH, HEIGHT)
        view.refreshFontIfNeeded()
        view.paint.typeface = face
        view.layoutDirty = true
        view.directMeasuredWidthPx = -1
        return view
    }

    private fun draw(view: BakeText): List<Double> =
        ink(Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888).also { view.drawBakeText(Canvas(it)) })

    private fun isHebrew(part: String) = part.any { it in '\u0590'..'\u05ff' }

    /** Each part alone and in its own direction, one after the other. A right-to-left line ends at the right edge. */
    private fun reference(paint: TextPaint, parts: List<String>, rtl: Boolean): List<Double> {
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        fun width(part: String) = paint.getRunAdvance(part, 0, part.length, 0, part.length, isHebrew(part), part.length)
        var x = if (rtl) WIDTH - parts.sumOf { width(it).toDouble() }.toFloat() else 0f
        for (part in parts) {
            canvas.drawTextRun(part, 0, part.length, 0, part.length, x, 60f, isHebrew(part), paint)
            x += width(part)
        }
        return ink(bitmap)
    }

    /** The share of the ink in each column. */
    private fun ink(bitmap: Bitmap): List<Double> {
        val columns = (0 until bitmap.width).map { x -> (0 until bitmap.height).sumOf { y -> Color.alpha(bitmap.getPixel(x, y)) } }
        val all = columns.sum()
        assertTrue("nothing drawn", all > 0)
        return columns.map { it.toDouble() / all }
    }

    /** How far the ink has to move, on average, to turn one drawing into the other (px). */
    private fun moved(a: List<Double>, b: List<Double>): Double {
        var ahead = 0.0
        return a.indices.sumOf { ahead += a[it] - b[it]; abs(ahead) }
    }

    private fun assertOrder(name: String, view: BakeText, case: Case) {
        val parts = case.parts.toList()
        val actual = draw(view)
        val distance = moved(reference(view.paint, parts, case.rtl), actual)
        assertTrue("$name '${case.text}' rtl=${case.rtl}: the ink is $distance px away", distance < SAME_PX)
        // The check sees reversed letters and digits: "LTR" for "RTL" and "021" for "120".
        val reversed = parts.map { if (isHebrew(it)) it else it.reversed() }
        val wrong = moved(reference(view.paint, reversed, case.rtl), actual)
        assertTrue("$name '${case.text}': reversed text is only $wrong px away", wrong > SAME_PX)
    }

    @Test
    fun oneLineHasItsWordsInOrder() {
        val failures = cases.mapNotNull { case ->
            runCatching { assertOrder("one line", view(case.text, case.rtl), case) }.exceptionOrNull()?.message
        }
        assertEquals(emptyList<String>(), failures)
    }

    /** A line break takes the text through the layout, and each line is a paragraph of its own. */
    @Test
    fun everyLineOfALongerTextHasItsWordsInOrder() {
        val failures = cases.mapNotNull { case ->
            runCatching { assertOrder("two lines", view("${case.text}\n${case.text}", case.rtl), case) }.exceptionOrNull()?.message
        }
        assertEquals(emptyList<String>(), failures)
    }

    @Test
    fun textLaidOutAtItsMeasuredWidthStaysOnOneLine() {
        val failures = mutableListOf<String>()
        for (text in cases.map { it.text }.distinct() + "$SHALOM $OLAM") for (rtl in listOf(false, true)) {
            for (sizeDp in listOf(11f, 13.5f, 16f, 27f)) {
                val measured = Float.fromBits((host.measureText(text, sizeDp, 400, 0, -1f) ushr 32).toInt()) * host.density
                val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
                view.applyText(text, Color.BLACK, sizeDp * host.density, 400, 0, 0, direction = if (rtl) 1 else 0)
                val layout = view.ensureLayout(ceil(measured).toInt())
                if (layout.lineCount != 1) failures += "$text $sizeDp rtl=$rtl: ${layout.lineCount} lines at $measured px"
                // The width is exact: rounded up to 1/64 px, and not wider for safety.
                val line = view.ensureLayout(WIDTH * 4).getLineMax(0)
                if (abs(measured - line) > 1f / 64 + 0.01f) failures += "$text $sizeDp rtl=$rtl: measured $measured, laid out $line"
            }
        }
        assertEquals(emptyList<String>(), failures)
    }

    private companion object {
        const val WIDTH = 700
        const val HEIGHT = 200
    }
}
