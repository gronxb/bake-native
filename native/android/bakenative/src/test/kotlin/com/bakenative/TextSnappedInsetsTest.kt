package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.text.Layout
import java.io.File
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A text that moves by a fraction of a pixel gets new insets. Its lines stay. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextSnappedInsetsTest {
    @get:Rule val core = CoreDecorationLines()

    private val words = "one two three four five six seven eight nine ten eleven twelve"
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

    private fun BakeText.show(str: String, top: Float, right: Float, bottom: Float, left: Float) = applyText(
        str = str, argb = Color.BLACK, fontSizePx = 20f, weight = 400, maxLines = 0, textAlign = 0,
        lineHeightPx = 24f, insetTopPx = top, insetRightPx = right, insetBottomPx = bottom, insetLeftPx = left,
    )

    private fun BakeText.drawn(): BakeText = apply { draw(Canvas(Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888))) }

    private fun BakeText.insets() = listOf(insetTopPx, insetRightPx, insetBottomPx, insetLeftPx)

    @Test
    fun newInsetsWithTheSameContentWidthKeepTheLines() {
        val tv = BakeText(RuntimeEnvironment.getApplication())
        // 199.5 px of content in a view of 200 px, then in one of 201 px.
        tv.show(words, 0f, 0.25f, 0f, 0.25f)
        tv.applyFrame(0, 0, 200, 96)
        val lines = tv.drawn().staticLayout
        val measured = tv.directMeasuredWidthPx
        // In the order of a batch: the frame, then the insets.
        tv.applyFrame(10, 5, 211, 101)
        tv.applyTextInsets(-0.5f, 0.75f, 0.5f, 0.75f)
        assertSame(lines, tv.drawn().staticLayout)
        assertEquals(measured, tv.directMeasuredWidthPx)
        // The control: another content width breaks the lines again.
        tv.applyTextInsets(0f, 40f, 0f, 0f)
        assertNotSame(lines, tv.drawn().staticLayout)
    }

    /** Where the glyphs of a paragraph in pieces start, and the rectangles of its lines. */
    private class DrawnPieces : Canvas(Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888)) {
        val runs = ArrayList<List<Float>>()
        val lines = ArrayList<List<Float>>()

        override fun drawTextRun(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int,
            x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            runs.add(listOf(x, y))
        }

        override fun drawRect(left: Float, top: Float, right: Float, bottom: Float, paint: Paint) {
            lines.add(listOf(left, top, right, bottom))
        }
    }

    /** The core sends such a paragraph only its new insets: no paint, no text. */
    @Test
    @Config(qualifiers = "mdpi")
    fun thePiecesOfAParagraphFollowItsInsetsAndAreNotPreparedAgain() {
        val tv = BakeText(RuntimeEnvironment.getApplication())
        val d = tv.density
        fun piece(run: Int, x: Float) = BakeInlineTextFragment(
            x = x, y = 4f, w = 40f, h = 18f, runIndex = run, baseline = 18f, ascent = 19f, descent = 4f, utf16End = 3,
        )
        fun run(text: String, decoration: Int) =
            BakeInlineRun(text, "", Color.BLACK, 16f, 400, false, decoration, 0f, 24f)
        fun drawn() = DrawnPieces().also { tv.drawBakeText(it) }
        fun check(name: String, left: Float, top: Float, underlineTop: Float) {
            val got = drawn()
            val baseline = top + 18f * d
            assertEquals(name, listOf(listOf(left, baseline), listOf(left + 60f * d, baseline)), got.runs)
            // At 1x Chromium draws the 16 px underline one pixel below the rounded baseline, one pixel thick.
            val x = left + 60f * d
            assertEquals(name, listOf(listOf(x, underlineTop, x + 40f * d, underlineTop + 1f)), got.lines)
        }
        tv.applyFrame(0, 0, 400, 96)
        // In the order of a batch: the paint, then the text.
        tv.applyInlinePaint(emptyList(), listOf(piece(0, 0f), piece(1, 60f)))
        tv.applyInlineRuns(listOf(run("one", 0), run("two", 1)))
        tv.show("onetwo", 2f, 0f, 0f, 3f)
        check("first", 3f, 2f, 21f)
        val prepared = tv.preparedInlineFragments
        val count = tv.inlineCache.textPrepareCount

        for ((left, top) in listOf(3.25f to 1.5f, 2.75f to 2.4f, 3f to 2f, 3f to 2.5f)) {
            tv.applyTextInsets(top, 0f, 0f, left)
            check("$left, $top", left, top, if (top == 2.5f) 22f else 21f)
        }
        // Halfway between two 1/64 px units, the core first rounds 20.4921875 to 20.5.
        tv.applyTextInsets(2.4921875f, 0f, 0f, 3f)
        check("half a unit below the tie", 3f, 2.4921875f, 22f)
        assertSame("the pieces stay", prepared, tv.preparedInlineFragments)
        assertEquals("prepared", count, tv.inlineCache.textPrepareCount)
    }

    /** The core tells it for each width. A value from before must not stay, also when the content width does. */
    @Test
    fun linesThatAreNoLongerUnbrokenAreBrokenAgain() {
        val tv = BakeText(RuntimeEnvironment.getApplication())
        fun spaced(text: String, width: Int, unbroken: Boolean): BakeText {
            tv.applyText(text, Color.BLACK, 20f, 400, 0, 0, lineHeightPx = 24f, letterSpacingPx = 1f)
            tv.applyUnbroken(unbroken)
            tv.applyFrame(0, 0, width, 96)
            return tv.drawn()
        }
        fun widest(text: String) = Layout.getDesiredWidth(text, tv.paint)
        spaced("one two", 400, true)
        // A little too wide, as a text with spacing can be in the box that the core made for one line of it.
        val width = ceil(widest("one two")).toInt() - 2
        assertEquals(2, spaced("one two", width, false).drawnLines())
        val broken = tv.staticLayout
        assertSame("the same value keeps the lines", broken, spaced("one two", width, false).staticLayout)
        assertEquals(1, spaced("one two", width, true).drawnLines())
        // A tick in a box of fixed size: the core has not measured the new text.
        assertEquals("the next text is too wide by far", 3, spaced("one two three", width, false).drawnLines())
        spaced("one two", width, false)
        assertEquals("the next text fits", 1, spaced("one", width, false).drawnLines())
    }

    /** A view that shows another row gets `setText` with the insets of that row. */
    @Test
    fun aReusedViewComparesWithTheInsetsItReallyHas() {
        val tv = BakeText(RuntimeEnvironment.getApplication())
        tv.applyFrame(0, 0, 200, 96)
        tv.show(words, 1f, 2f, 3f, 4f)
        tv.applyTextInsets(0.5f, 2f, 3.5f, 4f)
        assertEquals(listOf(0.5f, 2f, 3.5f, 4f), tv.insets())
        // The same text with the first insets is not "nothing changed".
        tv.show(words, 1f, 2f, 3f, 4f)
        assertEquals(listOf(1f, 2f, 3f, 4f), tv.insets())
        tv.applyTextInsets(0.5f, 2f, 3.5f, 4f)
        tv.show("another row", 0.5f, 2f, 3.5f, 4f)
        assertEquals(listOf(0.5f, 2f, 3.5f, 4f), tv.insets())
    }

    /** The box is as wide as its longest line, which ends within the first half of a pixel. */
    @Test
    fun aBoxOfTheWidthOfItsTextBreaksOnlyWhereTheTextDoes() {
        val probe = BakeText(RuntimeEnvironment.getApplication())
        probe.show(words, 0f, 0f, 0f, 0f)
        // At the size the lines are broken at. At the size on the screen a line can be narrower than its letters need.
        fun widthOf(line: String) = BakeTextLineBreaker.widestLinePx(line, probe.paint, null, null)
        val first = generateSequence("ab cd") { "$it e" }.first { widthOf(it) % 1f in 0.1f..0.4f }
        val width = widthOf(first)
        val frame = width.toInt() + 1
        val tv = BakeText(RuntimeEnvironment.getApplication())
        tv.show("$first\nx", 0f, frame - width, 0f, 0f)
        tv.applyFrame(0, 0, frame, 48)
        assertEquals(2, tv.drawn().staticLayout!!.lineCount)
    }
}
