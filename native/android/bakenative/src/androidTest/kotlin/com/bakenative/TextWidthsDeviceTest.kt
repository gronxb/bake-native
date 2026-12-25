package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.TextPaint
import kotlin.math.abs
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** How a device rounds the width of a letter, and what follows for a word in its own box and for a label's place. */
class TextWidthsDeviceTest {
    @get:Rule val device = TextOnDevice()

    @Before
    fun parityFonts() {
        // Names of their own: a registered font stays for the process.
        BakeTypefaceCache.registerFont("Device regular", device.font("BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.registerFont("Device medium", device.font("BakeParitySans-Medium.ttf"))
        BakeTypefaceCache.setDefaultFamily("Device regular")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** Android keeps a width in steps of 1/256 px of the text size. Whether it cuts or rounds depends on the version. */
    @Test
    fun aLetterIsWithinOneStepOfItsExactWidth() {
        val letters = (('a'..'z') + ('A'..'Z')).map { it.toString() }
        val paint = TextPaint().apply {
            placeLettersExactly()
            typeface = BakeTypefaceCache.getForText("H", 400)
        }
        fun steps(letter: String, sizePx: Float): Float {
            paint.textSize = sizePx
            return paint.getRunAdvance(letter, 0, 1, 0, 1, false, 1) * 256f
        }
        val wrong = ArrayList<String>()
        for (sizePx in listOf(27f, 31.5f, 36.75f, 42f, 57f)) {
            // At 64 times the size, the same rounding is 64 times as fine.
            val rows = letters.map { Triple(it, steps(it, sizePx), steps(it, sizePx * 64f) / 64f) }
            val between = rows.filter { (_, _, exact) -> exact % 1f in 0.05f..0.95f }
            device.say(
                "$sizePx px: ${between.size} of ${rows.size} letters are between two steps. Too narrow: " +
                    "${between.count { (_, step, exact) -> step < exact }}. By more than half a step: " +
                    "${between.count { (_, step, exact) -> abs(step - exact) > 0.52f }}",
            )
            for ((letter, step, exact) in rows.take(6)) device.say("$sizePx px, $letter: $step steps, exact $exact")
            rows.filter { (_, step, exact) -> abs(step - exact) > 1.02f }.mapTo(wrong) { "$sizePx px $it" }
        }
        assertEquals("letters further away than one step", emptyList<String>(), wrong)
    }

    /** Raw widths for the texts of #520, in device pixels. Chromium 159's are 124.84375 and 639.78125 px. */
    @Test
    fun theWidthsOfTwoTextsOfTheHeader() {
        val measurer = BakeTextMeasurer(1f)
        for ((text, sizePx, chromium) in listOf(
            Triple("Controls", 31.5f, 124.84375f),
            Triple("One .tsrx app on web, macOS and iOS", 36.75f, 639.78125f),
        )) {
            val width = Float.fromBits((measurer.measure(text, sizePx, 400, 0, -1f) ushr 32).toInt())
            val row = "$text at $sizePx px: $width px, Chromium $chromium px"
            device.say(row)
            assertTrue(row, abs(width - chromium) <= text.length / 256f + 1f / 64f)
        }
    }

    /** #514: red until lines are broken with the widths they are measured with. The message has the counts. */
    @Test
    fun aWordInABoxOfItsOwnWidthStaysWhole() {
        val cut = WordsInTheirOwnBox.cut()
        device.say("cut words: ${cut.ifEmpty { "none" }}")
        assertEquals("", cut)
    }

    /** The middle of the ink of a label, in device pixels, as in `RtlLinePlaceTest`. */
    private fun inkCenter(text: String, width: Float, align: Int, direction: Int): Float {
        val view = BakeText(device.context)
        val frame = ceil(width).toInt()
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = 28f, weight = 500, maxLines = 0, textAlign = align,
            direction = direction, insetRightPx = frame - width,
        )
        view.applyFrame(0, 0, frame, 60)
        val bitmap = Bitmap.createBitmap(frame, 60, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(bitmap))
        val pixels = IntArray(frame * 60).also { bitmap.getPixels(it, 0, frame, 0, 0, frame, 60) }
        val ink = pixels.sumOf { Color.alpha(it).toLong() }
        assertTrue("SETUP: \"$text\" is drawn", ink > 0)
        return pixels.indices.sumOf { Color.alpha(pixels[it]).toLong() * (it % frame) }.toFloat() / ink
    }

    /** The labels that stand elsewhere in the right-to-left box, for the two values that mean the same place. */
    private fun moved(alignLtr: Int, alignRtl: Int): List<String> {
        BakeTypefaceCache.setDefaultFamily("Device medium")
        device.screen(320)
        val found = ArrayList<String>()
        for (text in listOf("Controls", "Starter", "Stats")) for (width in listOf(146.94f, 150f, 151f, 160.5f)) {
            val left = inkCenter(text, width, alignLtr, direction = 0)
            val right = inkCenter(text, width, alignRtl, direction = 1)
            val row = "$text in $width px: $left and $right"
            device.say(row)
            if (abs(right - left) > 0.1f) found += row
        }
        return found
    }

    @Test
    fun aCenteredLabelStandsAtOnePlace() = assertEquals(emptyList<String>(), moved(1, 1))

    @Test
    fun aLabelAtTheLeftEdgeStandsAtOnePlace() = assertEquals(emptyList<String>(), moved(0, 2))

    @Test
    fun aLabelAtTheRightEdgeStandsAtOnePlace() = assertEquals(emptyList<String>(), moved(2, 0))
}
