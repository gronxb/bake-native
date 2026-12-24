package com.bakenative

import android.app.Activity
import android.graphics.Color
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.applyBatchText
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Not for `main`: red. A paragraph of two pieces without the core's own lines. Chromium 159 draws "HHHH HH" and ".H HHHH"
 * in 205 px, at 1, 2, 2.625 and 3 device pixels per px. Android keeps ".H" with the word before it and needs three lines,
 * so the last one is lost under a clamp of two lines, and is below the box without a clamp.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HostLinesOfAParagraphProbe {
    @get:Rule val core = CoreFontAnswers()

    @Before
    fun font() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** The lines Android makes of "HHHH " and [rest] in the box of 205 px. */
    private fun lines(maxLines: Int, argb: Int, vararg rest: String): List<String> {
        val host = createPointerTestHost(Robolectric.buildActivity(Activity::class.java).setup().get())
        val view = host.createView(VIEW_KIND_TEXT) as BakeText
        assertEquals("SETUP: a device pixel is a CSS pixel", 1f, view.density)
        fun run(text: String, color: Int) =
            DecodedTextRun(text = text, argb = color, weight = 400, fontSize = 40f, lineHeight = 48f)
        val runs = listOf(run(START + if (rest.isEmpty()) REST else "", Color.BLACK)) + rest.map { run(it, argb) }
        host.applyBatchText(view, DecodedTextRuns(maxLines = maxLines, textOverflow = 0, runs = runs))
        view.applyFrame(0, 0, 205, 96)
        val layout = view.ensureLayout(205f)
        return (0 until layout.lineCount).map { line ->
            layout.text.substring(layout.getLineStart(line), layout.getLineEnd(line)).replace("\u200B", "") +
                if (layout.getEllipsisCount(line) > 0) " (cut from ${layout.getEllipsisStart(line)})" else ""
        }
    }

    @Test
    fun twoColorsWithAClamp() = assertEquals("the lines", LINES, lines(2, Color.RED, REST))

    @Test
    fun twoColorsWithoutAClamp() = assertEquals("the lines", LINES, lines(0, Color.RED, REST))

    /** `HHHH {name}`: two pieces of one style. */
    @Test
    fun twoPiecesOfOneStyleWithoutAClamp() = assertEquals("the lines", LINES, lines(0, Color.BLACK, REST))

    /** The control: one piece goes another way in the host, which has the breaks of #1012. */
    @Test
    fun onePieceWithoutAClamp() = assertEquals("the lines", LINES, lines(0, Color.BLACK))

    private companion object {
        const val START = "HHHH "
        const val REST = "HH .H HHHH"
        val LINES = listOf("HHHH HH ", ".H HHHH")
    }
}
