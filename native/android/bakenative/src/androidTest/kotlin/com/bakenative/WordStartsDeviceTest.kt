package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.text.TextPaint
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * Where each word of a drawn line starts, against its exact place: the width of the letters before it, measured at 64
 * times the size. Chromium starts a word there, within 1/64 device px.
 *
 * The place of a drawn word is read from the pixels: the word is drawn alone at its exact place and at each sixteenth of
 * a pixel beside it, and the picture that is nearest to the line tells the place. Android draws letters at quarters of a
 * pixel, so up to 1/8 px is no answer about the line.
 */
class WordStartsDeviceTest {
    @get:Rule val device = TextOnDevice()

    private val texts = listOf(
        "Each line of this text ends at a space, and the last one is short.",
        "The quick brown fox jumps over the lazy dog while seven wizards hum.",
    )

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", device.font("BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** The width of the first [end] letters of [line], in device px. */
    private fun exact(paint: Paint, line: String, end: Int): Float {
        val large = TextPaint(paint).apply { textSize = paint.textSize * 64 }
        return large.getRunAdvance(line, 0, line.length, 0, line.length, false, end) / 64
    }

    /** How many sixteenths of a pixel [word] stands left of [exact] in [line]: 0 when several places look the same. */
    private fun left(line: Bitmap, word: String, paint: Paint, exact: Float, width: Float, baseline: Float): Int {
        val from = (floor(exact).toInt() - 1).coerceAtLeast(0)
        val columns = ceil(exact + width).toInt().coerceAtMost(line.width) - from
        val drawn = IntArray(columns * line.height)
        line.getPixels(drawn, 0, columns, from, 0, columns, line.height)
        val alone = Bitmap.createBitmap(line.width, line.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(alone)
        val pixels = IntArray(drawn.size)
        return (-4..20).sortedBy { abs(it) }.minBy { sixteenths ->
            alone.eraseColor(Color.WHITE)
            canvas.drawText(word, exact - sixteenths / 16f, baseline, paint)
            alone.getPixels(pixels, 0, columns, from, 0, columns, line.height)
            pixels.indices.sumOf { abs(Color.red(pixels[it]) - Color.red(drawn[it])) }
        }
    }

    /** For each word but the first of a line: how many sixteenths of a pixel it stands left of its exact place. */
    private fun displacements(text: String, sizeDp: Int, wrapped: Boolean, draw: (BakeText, Canvas) -> Unit): List<Int> {
        val size = sizeDp * device.density
        val lineHeight = ceil(size * 2)
        val view = BakeText(device.context)
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = size, weight = 400, maxLines = 0, textAlign = 0,
            lineHeightPx = lineHeight,
        )
        val width = ceil(exact(view.paint, text, text.length) * 1.2f).toInt()
        view.applyFrame(0, 0, if (wrapped) width * 2 / 5 else width, (lineHeight * if (wrapped) 6 else 1).toInt())
        val picture = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        Canvas(picture).also { it.drawColor(Color.WHITE) }.let { draw(view, it) }
        val paint = TextPaint(view.paint)
        val layout = view.staticLayout
        val lines = if (!wrapped) listOf(text) else (0 until checkNotNull(layout) { "SETUP: \"$text\" has one line" }.lineCount).map {
            layout.text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trimEnd()
        }
        check(!wrapped || lines.size > 1) { "SETUP: \"$text\" has one line" }
        val ascent = Math.round(-paint.fontMetrics.ascent).toFloat()
        val height = ascent + Math.round(paint.fontMetrics.descent)
        return lines.flatMapIndexed { i, line ->
            val one = Bitmap.createBitmap(picture, 0, (i * lineHeight).toInt(), picture.width, lineHeight.toInt())
            val baseline = chromiumBaseline(0f, lineHeight, ascent, height)
            val starts = line.indices.filter { it > 0 && line[it - 1] == ' ' }
            starts.map { start ->
                val word = line.substring(start).substringBefore(' ')
                val at = exact(paint, line, start)
                val wide = exact(paint, line, start + word.length) - at
                val sixteenths = left(one, word, paint, at, wide, baseline)
                if (abs(sixteenths) > 2) {
                    device.say("\"$word\" $sizeDp dp at ${device.density}: exact $at, drawn $sixteenths/16 px left of it")
                }
                sixteenths
            }
        }
    }

    /** `density: {sixteenths of a pixel left: words}` for each density at which a word is not in its place. */
    private fun misplaced(wrapped: Boolean, draw: (BakeText, Canvas) -> Unit): String = listOf(160, 320, 420, 480).mapNotNull { dpi ->
        device.screen(dpi)
        val all = texts.flatMap { text -> listOf(12, 14, 16, 20).flatMap { displacements(text, it, wrapped, draw) } }
        val counts = all.groupingBy { it }.eachCount().toSortedMap()
        device.say("at ${device.density}, ${if (wrapped) "wrapped" else "one line"}: sixteenths of a px left of the exact place -> words: $counts")
        if (counts.keys.all { abs(it) <= 2 }) null else "${device.density}: $counts"
    }.joinToString("\n")

    @Test
    fun theWordsOfOneLineStandInTheirPlace() = assertEquals("", misplaced(wrapped = false) { view, canvas -> view.drawBakeText(canvas) })

    @Test
    fun theWordsOfAWrappedTextStandInTheirPlace() =
        assertEquals("", misplaced(wrapped = true) { view, canvas -> view.drawBakeText(canvas) })

    /** Not the code of the app: the same line drawn at 64 times the size on a canvas that is 64 times smaller. */
    @Test
    fun drawnAt64TimesTheSizeTheyWould() = assertEquals(
        "",
        misplaced(wrapped = false) { view, canvas ->
            val paint = TextPaint(view.paint)
            val ascent = Math.round(-paint.fontMetrics.ascent).toFloat()
            val height = ascent + Math.round(paint.fontMetrics.descent)
            val baseline = chromiumBaseline(0f, view.height.toFloat(), ascent, height)
            paint.textSize *= 64
            canvas.scale(1 / 64f, 1 / 64f)
            canvas.drawText(view.textValue, 0f, baseline * 64, paint)
        },
    )
}
