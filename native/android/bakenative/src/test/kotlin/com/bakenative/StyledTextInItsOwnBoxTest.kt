package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.FloatQuad
import com.bakenative.batch.HostNodeKind
import java.util.Random
import kotlin.math.ceil
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A text of two or three styles, without `letter-spacing`, in a box as wide as the core measured it. The core adds the
 * widths of its parts, each rounded up to 1/64 device px. Android adds them in its own way when it breaks the text, so
 * its sum can be wider than the box. The core tells it that no line was broken, and the text stays on one line.
 *
 * That the core does tell it is a test of its own, `unbroken_text.rs` in `bake-core`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StyledTextInItsOwnBoxTest {
    private val densities = listOf(160 to 1f, 200 to 1.25f, 320 to 2f, 420 to 2.625f, 480 to 3f)

    /** Two to four words, cut into two or three parts at any letter. The parts differ in color, and some in the font. */
    private val texts: List<List<DecodedTextRun>> = Random(514).let { random ->
        val letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!%"
        val colors = listOf(Color.BLACK, Color.RED, Color.BLUE)
        List(1_000) {
            val text = (0..1 + random.nextInt(3)).joinToString(" ") {
                (0..1 + random.nextInt(9)).map { letters[random.nextInt(letters.length)] }.joinToString("")
            }
            val cuts = generateSequence { 1 + random.nextInt(text.length - 1) }.distinct().take(1 + random.nextInt(2)).toList()
            (listOf(0) + cuts.sorted() + text.length).zipWithNext().mapIndexed { i, (start, end) ->
                DecodedTextRun(
                    text.substring(start, end), "", colors[i], weight = if (random.nextInt(3) == 0) 700 else 400,
                    italic = random.nextInt(4) / 3, fontSize = if (random.nextInt(3) == 0) 18.5f else 15f, lineHeight = 24f,
                )
            }
        }
    }

    /** The width of the box in 1/64 device px, as the core adds it up. */
    private fun units(measurer: BakeTextMeasurer, runs: List<DecodedTextRun>, density: Float): Double = runs.sumOf { run ->
        val advances = measurer.runAdvances("", run.text, run.fontSize, run.weight, run.italic != 0, false, 0)
        ceil(run.text.indices.sumOf { advances[it].toDouble() } * density * 64.0 - 1e-3)
    }

    /** The texts that are not drawn on one line, in boxes that are [lessPx] device px narrower than the core measured. */
    private fun broken(lessPx: Int, unbroken: Boolean): List<String> = densities.flatMap { (dpi, density) ->
        RuntimeEnvironment.setQualifiers("+${dpi}dpi")
        val context = RuntimeEnvironment.getApplication()
        assertEquals("SETUP", density, context.resources.displayMetrics.density)
        val root = BakeView(context)
        val host = BakeViewHost(
            context = context,
            onDispatchEvent = { _, _, _, _ -> },
            onSetScrollOffset = { _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onNativeCommit = {},
        ).also { it.rootViewProvider = { root } }
        host.batchRegistry.commit { host.batchRegistry.createView(2, HostNodeKind.Text, 0) }
        val view = host.resolveView(2) as BakeText
        val canvas = Canvas(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888))
        val measurer = BakeTextMeasurer(density)
        texts.mapNotNull { runs ->
            val box = (units(measurer, runs, density) / 64.0).toFloat() - lessPx
            val frame = ceil(box)
            host.batchRegistry.commit {
                host.batchRegistry.setFrame(2, 0f, 0f, frame / density, 24f)
                val insets = FloatQuad(0f, (frame - box) / density, 0f, 0f)
                host.batchRegistry.setText(2, DecodedTextRuns(insets = insets, runs = runs, unbroken = unbroken))
            }
            view.drawBakeText(canvas)
            assertNotNull("SETUP: the text has several styles", view.styledText)
            val lines = checkNotNull(view.drawnLines()) { "SETUP: $runs at $density was not drawn" }
            if (lines == 1) null else "${runs.map { it.text }} at $density: $lines lines in $box px"
        }
    }

    @Test
    fun aTextOfSeveralStylesStaysOnOneLineInItsOwnBox() = assertEquals(emptyList<String>(), broken(0, unbroken = true))

    /** The word of the core counts and not the width: in a box that is 2 px too narrow no text has a second line. */
    @Test
    fun aTextThatTheCoreDidNotBreakStaysOnOneLineInANarrowerBox() = assertEquals(0, broken(2, unbroken = true).size)

    /** The check sees a second line: without the bit, 2 px too narrow, each text has one. */
    @Test
    fun aBoxTwoPixelsTooNarrowIsSeen() = assertEquals(texts.size * densities.size, broken(2, unbroken = false).size)
}
