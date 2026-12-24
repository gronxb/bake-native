package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.Path
import android.graphics.RectF
import android.view.View.MeasureSpec
import android.view.inputmethod.EditorInfo
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The letters of a text field stand where the letters of a `<Text>` stand, and both as in Chromium. Android rounds the
 * width of each letter of an `EditText` to whole px: 20 Korean letters end 7 px too late at 16 CSS px and 16 px too early
 * at 14. The expected widths are from Chromium 159 with the same font file at a device scale of 2.625, in device px.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FieldLetterPlaceTest {
    private class Line(val text: String, val fontPx: Float, val chromiumPx: Float)

    private val lines = listOf(
        Line(LATIN, 16 * SCALE, 456.50f),
        Line(KOREAN, 16 * SCALE, 772.73f),
        Line(LATIN, 14 * SCALE, 399.45f),
        Line(KOREAN, 14 * SCALE, 676.14f),
    )
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    @Before
    fun oneFontForAllLetters() {
        BakeTypefaceCache.registerFont("Field letters", repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Field letters")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun field(line: Line, multiline: Boolean = false) = BakeTextInput(activity, multiline).apply {
        applyTextStyle(Color.BLACK, line.fontPx, 400, false, 0, 0f, 0f, 0f, 0f)
    }

    private fun BakeTextInput.laidOut() = apply {
        val exactly = { size: Int -> MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY) }
        measure(exactly(1200), exactly(400))
        layout(0, 0, 1200, 400)
    }

    /** Where a `<Text>` ends its first [count] letters. */
    private fun edge(line: Line, count: Int): Float = BakeText(activity).paint.run {
        textSize = line.fontPx
        typeface = BakeTypefaceCache.get(400)
        getRunAdvance(line.text, 0, line.text.length, 0, line.text.length, false, count)
    }

    @Test
    fun aTextIsAsWideAsInChromium() {
        for (line in lines) assertEquals("${line.text} at ${line.fontPx} px", line.chromiumPx, edge(line, line.text.length), 0.1f)
    }

    @Test
    fun aValueIsAsWideAsInChromium() {
        for (line in lines) {
            val field = field(line).apply { applyControlValue(line.text, false) }.laidOut()
            assertEquals("${line.text} at ${line.fontPx} px", line.chromiumPx, field.layout.getLineWidth(0), 0.1f)
        }
    }

    /** The hint has a layout of its own, which a `TextView` does not show. It is made with the field's paint. */
    @Test
    fun aPlaceholderIsMeasuredWithTheSamePaint() {
        for (line in lines) {
            val field = field(line).apply { applyPlaceholder(line.text) }
            field.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
            // Android gives the hint whole px, and may leave room for the caret.
            val width = field.measuredWidth - field.compoundPaddingLeft - field.compoundPaddingRight
            assertEquals("${line.text} at ${line.fontPx} px", line.chromiumPx, width.toFloat(), 2f)
        }
    }

    @Test
    fun eachLineOfATextAreaIsAsWideAsInChromium() {
        for (line in lines) {
            val value = "${line.text}\n${line.text}\n${line.text}"
            val field = field(line, multiline = true).apply { applyControlValue(value, false) }.laidOut()
            assertEquals("SETUP: the lines", 3, field.lineCount)
            for (i in 0 until 3) assertEquals("line $i at ${line.fontPx} px", line.chromiumPx, field.layout.getLineMax(i), 0.1f)
        }
    }

    @Test
    fun theCaretAndTheSelectionStandBetweenTheLetters() {
        for (line in lines) {
            val layout = field(line).apply { applyControlValue(line.text, false) }.laidOut().layout
            val path = Path()
            val box = RectF()
            for (i in 0 until line.text.length) {
                val from = edge(line, i)
                val to = edge(line, i + 1)
                assertEquals("the caret before letter $i of ${line.text}", from, layout.getPrimaryHorizontal(i), 0.1f)
                layout.getSelectionPath(i, i + 1, path)
                path.computeBounds(box, true)
                assertEquals("the selection of letter $i starts", from, box.left, 0.1f)
                assertEquals("the selection of letter $i ends", to, box.right, 0.1f)
            }
        }
    }

    @Test
    fun anOpenSyllableStandsWhereTheFinishedOneDoes() {
        val line = lines[1]
        val field = field(line).apply {
            applyControlValue(line.text.dropLast(1), false)
            setSelection(line.text.length - 1)
        }
        val keyboard = field.onCreateInputConnection(EditorInfo())!!
        keyboard.setComposingText(line.text.takeLast(1), 1)
        field.laidOut()
        assertEquals("SETUP: the value", line.text, field.text.toString())
        assertEquals("open", line.chromiumPx, field.layout.getLineWidth(0), 0.1f)
        keyboard.finishComposingText()
        field.laidOut()
        assertEquals("finished", line.chromiumPx, field.layout.getLineWidth(0), 0.1f)
    }

    private companion object {
        const val SCALE = 2.625f
        const val LATIN = "Hamburgefonstivxyzwk"
        const val KOREAN = "같국규그꿉끝네는니다도라레로리면문바브스"
    }
}
