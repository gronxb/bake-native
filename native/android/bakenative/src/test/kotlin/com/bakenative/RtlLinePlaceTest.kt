package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A Latin label stands at the same place in a left-to-right box and in a right-to-left one, when both center it or put
 * it at the same edge. The second box draws it with a `StaticLayout`, whose own centering rounds the width of the line
 * to an even number of pixels. These are the labels of the parity screen `app-rtl-root` at 2 device pixels per dp.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RtlLinePlaceTest {
    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    @Before
    fun parityFont() {
        // A name of its own: a registered font stays for the process, and other classes register the regular face.
        BakeTypefaceCache.registerFont("Label place", File(fonts, "BakeParitySans-Medium.ttf"))
        BakeTypefaceCache.setDefaultFamily("Label place")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** The middle of the ink, in device pixels. It also shows a move by a part of a pixel. */
    private fun inkCenter(text: String, width: Float, align: Int, direction: Int): Float {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val frame = ceil(width).toInt()
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = 28f, weight = 500, maxLines = 0, textAlign = align,
            direction = direction, insetRightPx = frame - width,
        )
        view.applyFrame(0, 0, frame, 60)
        val bitmap = Bitmap.createBitmap(frame, 60, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(bitmap))
        var ink = 0L
        var moment = 0L
        for (y in 0 until 60) for (x in 0 until frame) {
            val alpha = Color.alpha(bitmap.getPixel(x, y))
            ink += alpha
            moment += alpha.toLong() * x
        }
        assertTrue("SETUP: \"$text\" is drawn", ink > 0)
        return moment.toFloat() / ink
    }

    /** The labels that stand elsewhere in the right-to-left box, for the two values that mean the same place. */
    private fun moved(alignLtr: Int, alignRtl: Int): List<String> {
        val found = ArrayList<String>()
        for (text in listOf("Controls", "Starter", "Stats")) for (width in WIDTHS) {
            val left = inkCenter(text, width, alignLtr, direction = 0)
            val right = inkCenter(text, width, alignRtl, direction = 1)
            // Rounding the line moves it by 0.33 pixels or more.
            if (abs(right - left) > 0.1f) found += "$text in $width px: $left and $right"
        }
        return found
    }

    @Test
    fun centered() = assertEquals(emptyList<String>(), moved(CENTER, CENTER))

    /** The start of a left-to-right line is the end of a right-to-left one. */
    @Test
    fun atTheLeftEdge() = assertEquals(emptyList<String>(), moved(START, END))

    @Test
    fun atTheRightEdge() = assertEquals(emptyList<String>(), moved(END, START))

    private companion object {
        const val START = 0
        const val CENTER = 1
        const val END = 2

        /** Boxes on whole pixels and on parts of them. */
        val WIDTHS = listOf(146.94f, 150f, 151f, 160.5f)
    }
}
