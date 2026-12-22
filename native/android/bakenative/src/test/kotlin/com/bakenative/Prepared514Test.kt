package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.floor

/** Text whose box lost part of a pixel to snapping, and that has no measured layout to draw. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class Prepared514Test {
    private val phrase = "after a forced break"
    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", font)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() {
        BakeTypefaceCache.setDefaultFamily(null)
    }

    /** The label, and the content width in dp that the core measured with. */
    private fun snapped(text: String, spacing: Float = 0f, maxLines: Int = 0): Pair<BakeText, Float> {
        for (i in 0 until 64) {
            val size = 16f + i / 32f
            val view = BakeText(RuntimeEnvironment.getApplication())
            view.applyText(
                str = text, argb = -0x1000000, fontSizePx = size, weight = 400, maxLines = maxLines,
                textAlign = 0, textOverflow = if (maxLines > 0) 1 else 0, lineHeightPx = 24f,
                letterSpacingPx = spacing,
            )
            // `measureText` rounds up, so take the advance from the run itself.
            val exact = view.paint.getRunAdvance(phrase, 0, phrase.length, 0, phrase.length, false, phrase.length)
            if (exact - floor(exact) !in 0.4f..0.8f) continue
            view.applyFrame(0, 0, floor(exact).toInt(), 48)
            return view to exact / view.density
        }
        throw AssertionError("no size has a fractional advance")
    }

    private fun lines(view: BakeText): List<String> {
        view.dumpLineCount()
        val layout = view.staticLayout!!
        return (0 until layout.lineCount).map {
            layout.text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trim()
        }
    }

    @Test
    fun textWithoutAMeasuredWidthKeepsItsLastWord() {
        val (view, _) = snapped("wraps\n$phrase")
        assertNull(view.preparedLayout)
        assertEquals(listOf("wraps", phrase), lines(view))
    }

    @Test
    fun textWhoseWidthArrivesLateKeepsItsLastWord() {
        val (view, width) = snapped("wraps\n$phrase")
        assertEquals("before the width", listOf("wraps", phrase), lines(view))
        view.preparedWidth = width
        assertEquals("after the width", listOf("wraps", phrase), lines(view))
    }

    /** A wide spacing could give the last word room and hide the fault. It belongs to #611. */
    @Test
    fun spacedTextKeepsItsLastWord() {
        val (view, width) = snapped("wraps\n$phrase", spacing = 0.02f)
        view.preparedWidth = width
        assertNull(BakePreparedText(view.density).accept(view, width))
        assertEquals(listOf("wraps", phrase), lines(view))
    }

    /** Two full lines fit a limit of two. An earlier first break would end the text in "…". */
    @Test
    fun textWithALineLimitKeepsItsLastWord() {
        val (view, width) = snapped("$phrase $phrase", maxLines = 2)
        view.preparedWidth = width
        assertNull(BakePreparedText(view.density).accept(view, width))
        assertEquals(listOf(phrase, phrase), lines(view))
    }
}
