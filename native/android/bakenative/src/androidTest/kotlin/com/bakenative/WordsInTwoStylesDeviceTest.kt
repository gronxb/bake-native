package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.Layout
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.batch.CountedLines
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.FloatQuad
import com.bakenative.batch.HostNodeKind
import kotlin.math.ceil
import org.junit.Assert.assertEquals
import org.junit.Test

/** `WordsInTwoStyles` in the text library and the fonts of the device. Android 9 has one of its own (#514). */
class WordsInTwoStylesDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** A failure on the main thread would end the process, so it is thrown here. */
    private fun onMain(work: () -> Unit) {
        var result = Result.success(Unit)
        instrumentation.runOnMainSync { result = runCatching(work) }
        result.getOrThrow()
    }

    /** The view of [words] as a commit of the core makes it, in a box of [widthPx] and [lines] lines. */
    private fun drawn(words: WordsInTwoStyles, widthPx: Float, lines: Int, counted: CountedLines): BakeText {
        val context = instrumentation.targetContext
        val density = context.resources.displayMetrics.density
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
        val frame = ceil(widthPx)
        fun run(text: String, argb: Int) = DecodedTextRun(
            text, "", argb, 400, fontSize = WordsInTwoStyles.SIZE_DP, letterSpacing = words.spacingDp,
            lineHeight = WordsInTwoStyles.LINE_DP,
        )
        host.batchRegistry.commit {
            host.batchRegistry.createView(2, HostNodeKind.Text, 0)
            host.batchRegistry.setFrame(2, 0f, 0f, frame / density, lines * WordsInTwoStyles.LINE_DP)
        }
        host.batchRegistry.setText(
            2,
            DecodedTextRuns(
                insets = FloatQuad(0f, (frame - widthPx) / density, 0f, 0f),
                runs = listOf(run(words.first, Color.BLACK), run(words.second, Color.RED)),
                countedLines = counted,
            ),
        )
        val view = host.resolveView(2) as BakeText
        assertEquals("SETUP: ${words.name}: the frame", frame.toInt(), view.width)
        view.draw(Canvas(Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)))
        return view
    }

    private fun lines(words: WordsInTwoStyles, widthPx: Float, lines: Int, counted: CountedLines): List<String> {
        val layout = checkNotNull(drawn(words, widthPx, lines, counted).staticLayout)
        return (0 until layout.lineCount).map { words.text().substring(layout.getLineStart(it), layout.getLineEnd(it)) }
    }

    /** In CSS a color does not break a line. The core counted one line, and the box has the height of one. */
    @Test
    fun theyStayOnOneLineInTheBoxOfTheCore() = onMain {
        val setup = ArrayList<String>()
        val wrong = ArrayList<String>()
        for (words in WordsInTwoStyles.ALL) {
            val density = instrumentation.targetContext.resources.displayMetrics.density
            val box = words.boxPx(density)
            val view = drawn(words, box, 1, CountedLines.Whole)
            val whole = Layout.getDesiredWidth(checkNotNull(view.styledText), view.paint)
            // A layout has whole pixels, so less than one more would not show the fault.
            if (whole <= ceil(box) || whole - box >= 3 * density) setup += "${words.name}, $whole px in $box"
            val lines = lines(words, box, 1, CountedLines.Whole)
            if (lines != listOf(words.text())) wrong += "${words.name}, $whole px in $box: $lines"
        }
        assertEquals("SETUP: wider than the box, by less than 3 dp", emptyList<String>(), setup)
        assertEquals(emptyList<String>(), wrong)
    }

    /** The other way round: where the core counted two lines, or the text is much too wide, the space ends a line. */
    @Test
    fun aBoxThatIsReallyTooNarrowBreaksAtTheSpace() = onMain {
        for (words in WordsInTwoStyles.ALL.filter { ' ' in it.text() }) {
            val density = instrumentation.targetContext.resources.displayMetrics.density
            val two = listOf(words.text().substringBefore(' ') + " ", words.text().substringAfter(' '))
            val box = words.boxPx(density)
            assertEquals("${words.name}, two lines counted", two, lines(words, box - 1, 2, CountedLines.Broken))
            assertEquals("${words.name}, 6 dp too narrow", two, lines(words, box - 6 * density, 1, CountedLines.Untold))
        }
    }

    /** Text without a space breaks too. The core counted two lines, so the text is not drawn as one. */
    @Test
    fun aTextWithoutASpaceKeepsTheTwoLinesOfTheCore() = onMain {
        val words = WordsInTwoStyles.KOREAN
        val box = words.boxPx(instrumentation.targetContext.resources.displayMetrics.density)
        assertEquals("SETUP: in its own box", listOf(words.text()), lines(words, box, 1, CountedLines.Whole))
        assertEquals("1 px too narrow", listOf(words.text().dropLast(1), words.text().takeLast(1)), lines(words, box - 1, 2, CountedLines.Broken))
    }
}
