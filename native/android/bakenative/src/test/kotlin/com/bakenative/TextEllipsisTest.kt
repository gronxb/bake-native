package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.TextPaint
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The "…" of a cut text is no part of the text: Chromium shapes it on its own. The parity font shows the difference.
 * Its "…" is 2048 units wide with the dots in the middle on its own, and 2169 units wide with the dots on the
 * baseline beside a Latin letter.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextEllipsisTest {
    /** A connected range of columns with ink, and its rows. */
    private data class Ink(val left: Int, val right: Int, val top: Int, val bottom: Int)

    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", font)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun bitmap() = Bitmap.createBitmap(400, 2 * LINE, Bitmap.Config.ARGB_8888)

    private fun ink(pixels: Bitmap, rows: IntRange): List<Ink> {
        val found = ArrayList<Ink>()
        for (x in 0 until pixels.width) {
            val column = rows.filter { Color.alpha(pixels.getPixel(x, it)) >= 128 }
            if (column.isEmpty()) continue
            val last = found.lastOrNull()
            if (last != null && last.right == x - 1) {
                found[found.lastIndex] =
                    Ink(last.left, x, minOf(last.top, column.first()), maxOf(last.bottom, column.last()))
            } else {
                found += Ink(x, x, column.first(), column.last())
            }
        }
        return found
    }

    private fun view(text: String, lines: Int, width: Float, direction: Int) =
        BakeText(RuntimeEnvironment.getApplication()).apply {
            val frame = ceil(width).toInt()
            applyText(
                str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = lines, textAlign = 0,
                textOverflow = 1, direction = direction, lineHeightPx = LINE.toFloat(), insetRightPx = frame - width,
            )
            applyFrame(0, 0, frame, LINE * lines)
        }

    private fun paint(): TextPaint = TextPaint(view("H", 1, 100f, 0).paint)

    /** [count] letters and a "…" of its own, as Chromium places them in a line [width] px wide. */
    private fun expected(count: Int, width: Float, direction: Int): List<Ink> {
        val paint = paint()
        val letters = "H".repeat(count)
        val lettersWidth = paint.measureText(letters)
        val pixels = bitmap()
        val canvas = Canvas(pixels)
        val start = if (direction == 1) width - lettersWidth else 0f
        canvas.drawText(letters, start, BASELINE, paint)
        canvas.drawText("…", if (direction == 1) start - paint.measureText("…") else lettersWidth, BASELINE, paint)
        return ink(pixels, 0 until LINE)
    }

    /**
     * Cuts a text in a line that has [room] px more than [LETTERS] letters and a "…" of its own need.
     * The letters stand on the baseline, so all rows are counted from their last one.
     */
    private fun assertCutAsInChromium(room: Float, direction: Int, line: Int) {
        val paint = paint()
        val width = paint.measureText("H".repeat(LETTERS)) + paint.measureText("…") + room
        assertTrue("one more letter does not fit", room < paint.measureText("H"))
        // The long word does not fit beside the first one, so it starts the second line.
        val text = if (line == 0) "H".repeat(12) else "HHH " + "H".repeat(12)
        val pixels = bitmap()
        view(text, line + 1, width, direction).drawBakeText(Canvas(pixels))

        fun fromTheBaseline(all: List<Ink>): List<Ink> {
            val baseline = all.maxByOrNull { it.bottom - it.top }?.bottom ?: 0
            return all.map { it.copy(top = it.top - baseline, bottom = it.bottom - baseline) }
        }
        val want = fromTheBaseline(expected(LETTERS, width, direction))
        val got = fromTheBaseline(ink(pixels, line * LINE until (line + 1) * LINE))
        assertEquals("letters and dots in $got", want.size, got.size)
        assertEquals("rows of ink", want.map { it.top to it.bottom }, got.map { it.top to it.bottom })
        for ((a, b) in want.zip(got)) {
            assertTrue("columns: $want, drawn $got", abs(a.left - b.left) <= 1 && abs(a.right - b.right) <= 1)
        }
    }

    /** The control: without two different signs in the font, the tests below prove nothing. */
    @Test
    fun theFontHasAnotherSignBesideALetter() {
        val paint = paint()
        val own = paint.measureText("…")
        val beside = paint.measureText("H…") - paint.measureText("H")
        assertTrue("$own px alone, $beside px beside a letter", beside - own in 2f..3f)

        fun dots(text: String): Pair<Int, Int> {
            val pixels = bitmap()
            Canvas(pixels).drawText(text, 0f, BASELINE, paint)
            return ink(pixels, 0 until LINE).last().let { it.top to it.bottom }
        }
        assertNotEquals(dots("…"), dots("H…"))
    }

    /** Both signs have room, so only the sign itself can differ. */
    @Test
    fun oneLineLeftToRight() = assertCutAsInChromium(room = 6f, direction = 0, line = 0)

    @Test
    fun secondLineLeftToRight() = assertCutAsInChromium(room = 6f, direction = 0, line = 1)

    @Test
    fun oneLineRightToLeft() = assertCutAsInChromium(room = 6f, direction = 1, line = 0)

    @Test
    fun secondLineRightToLeft() = assertCutAsInChromium(room = 6f, direction = 1, line = 1)

    /** Only the narrower sign has room. Measured with the other one, the text loses a letter too many. */
    @Test
    fun oneLineLeftToRightKeepsEachLetterThatFits() = assertCutAsInChromium(room = 1f, direction = 0, line = 0)

    @Test
    fun secondLineLeftToRightKeepsEachLetterThatFits() = assertCutAsInChromium(room = 1f, direction = 0, line = 1)

    @Test
    fun oneLineRightToLeftKeepsEachLetterThatFits() = assertCutAsInChromium(room = 1f, direction = 1, line = 0)

    @Test
    fun secondLineRightToLeftKeepsEachLetterThatFits() = assertCutAsInChromium(room = 1f, direction = 1, line = 1)

    private companion object {
        const val SIZE = 40f
        const val LINE = 60
        const val BASELINE = 45f
        const val LETTERS = 4
    }
}
