package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.Layout
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.FloatQuad
import com.bakenative.batch.HostNodeKind
import kotlin.math.ceil
import org.junit.Assert.assertEquals
import org.junit.Test

/** `LinesOfTheCore` in the text library and the fonts of the device. Android 9 has one of its own (#514). */
class LinesOfTheCoreDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val density = context.resources.displayMetrics.density

    /** A failure on the main thread would end the process, so it is thrown here. */
    private fun onMain(work: () -> Unit) {
        var result = Result.success(Unit)
        instrumentation.runOnMainSync { result = runCatching(work) }
        result.getOrThrow()
    }

    /** What the core sends: a text of one style without spacing is not told, Android measured it with the same widths. */
    private fun told(text: LinesOfTheCore) = text.lines == 1 && (text.parts.size > 1 || text.spacingDp != 0f)

    /** The view of [text] as a commit of the core makes it, drawn once. */
    private fun drawn(text: LinesOfTheCore, widthPx: Float, unbroken: Boolean = told(text)): BakeText {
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
        val runs = text.parts.mapIndexed { i, part ->
            DecodedTextRun(
                part, "", if (i == 0) Color.BLACK else Color.RED, 400, fontSize = WordsInTwoStyles.SIZE_DP,
                letterSpacing = text.spacingDp, lineHeight = WordsInTwoStyles.LINE_DP,
            )
        }
        host.batchRegistry.commit {
            host.batchRegistry.createView(2, HostNodeKind.Text, 0)
            host.batchRegistry.setFrame(2, 0f, 0f, frame / density, text.boxLines * WordsInTwoStyles.LINE_DP)
            val insets = FloatQuad(0f, (frame - widthPx) / density, 0f, 0f)
            host.batchRegistry.setText(2, DecodedTextRuns(textAlign = text.textAlign, insets = insets, runs = runs, unbroken = unbroken))
        }
        val view = host.resolveView(2) as BakeText
        assertEquals("SETUP: ${text.name}: the frame", frame.toInt(), view.width)
        view.draw(Canvas(Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)))
        return view
    }

    /** Each text that is not drawn with the lines of the core. */
    private fun wrong(texts: List<LinesOfTheCore>): List<String> = texts.mapNotNull { text ->
        val box = text.boxPx(density)
        val view = drawn(text, box)
        val lines = view.drawnLines()
        if (lines == text.lines) null
        else "${text.name}: drawn on $lines, counted ${text.lines}, ${wholePx(view)} px in $box"
    }

    private fun wholePx(view: BakeText) = Layout.getDesiredWidth(view.styledText ?: view.textValue, view.paint)

    @Test
    fun aTextHasTheLinesOfTheCoreAlsoWhenTheBoxDoesNotTell() = onMain {
        val setup = LinesOfTheCore.UNKNOWN.mapNotNull { text ->
            val box = text.boxPx(density)
            val whole = wholePx(drawn(text, box))
            // A layout has whole pixels, so less than one more would not show the fault.
            if (whole > ceil(box) && whole - box < 3 * density) null else "${text.name}, $whole px in $box"
        }
        assertEquals("SETUP: wider than the box, by less than 3 dp", emptyList<String>(), setup)
        assertEquals(emptyList<String>(), wrong(LinesOfTheCore.UNKNOWN))
    }

    /** The bit alone keeps the line: the same text in the same box, 1 px too narrow, with and without it. */
    @Test
    fun onlyTheUnbrokenBitKeepsATextInANarrowerBoxOnOneLine() = onMain {
        for (text in LinesOfTheCore.UNKNOWN.filter { it.lines == 2 }) {
            val box = text.boxPx(density)
            assertEquals("${text.name}, broken by the core", 2, drawn(text, box, unbroken = false).drawnLines())
            assertEquals("${text.name}, wrongly told unbroken", 1, drawn(text, box, unbroken = true).drawnLines())
        }
    }

    @Test
    fun aTextHasTheLinesOfTheCoreWhenTheBoxTells() = onMain {
        assertEquals(emptyList<String>(), wrong(LinesOfTheCore.KNOWN))
    }

    @Test
    fun aSpacedTextInABoxOfFixedSizeBreaksAsOneWithoutSpacing() = onMain {
        assertEquals(emptyList<String>(), wrong(LinesOfTheCore.FIXED))
    }
}
