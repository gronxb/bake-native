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
 * Not for `main`: red. A paragraph of two styles under a clamp of two lines, without the core's own lines. Chromium 159
 * draws "HHHH HH" and ".H HHHH" in 205 px and cuts nothing, at 1, 2, 2.625 and 3 device pixels per px. Android keeps ".H"
 * with the word before it and needs three lines, so words are lost. The core now sends its lines with every clamp.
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

    private fun run(text: String, argb: Int) =
        DecodedTextRun(text = text, argb = argb, weight = 400, fontSize = 40f, lineHeight = 48f)

    @Test
    fun theHostKeepsEveryWord() {
        val host = createPointerTestHost(Robolectric.buildActivity(Activity::class.java).setup().get())
        val view = host.createView(VIEW_KIND_TEXT) as BakeText
        assertEquals("SETUP: a device pixel is a CSS pixel", 1f, view.density)
        val runs = listOf(run("HHHH ", Color.BLACK), run("HH .H HHHH", Color.RED))
        host.applyBatchText(view, DecodedTextRuns(maxLines = 2, textOverflow = 0, runs = runs))
        view.applyFrame(0, 0, 205, 96)
        val layout = view.ensureLayout(205f)
        val last = layout.lineCount - 1
        val drawn = (0..last).map { line ->
            layout.text.substring(layout.getLineStart(line), layout.getLineEnd(line)) +
                if (layout.getEllipsisCount(line) > 0) " (cut from ${layout.getEllipsisStart(line)})" else ""
        }
        assertEquals("the lines", listOf("HHHH HH ", ".H HHHH"), drawn)
    }
}
