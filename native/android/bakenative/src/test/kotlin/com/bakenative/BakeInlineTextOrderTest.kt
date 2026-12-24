package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.TextPaint
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val AB = "\u05d0\u05d1"
private const val GD = "\u05d2\u05d3"

/** The order of the characters on the screen, read from the draw calls. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeInlineTextOrderTest {
    @get:Rule val core = CoreFontAnswers()

    private class DrawnRun(val text: String, val x: Float, val y: Float, val rtl: Boolean, val typeface: Typeface?)

    /** Android draws a run in the direction of the call, whatever its characters are. */
    private class RecordingCanvas : Canvas(Bitmap.createBitmap(800, 200, Bitmap.Config.ARGB_8888)) {
        val runs = ArrayList<DrawnRun>()

        override fun drawTextRun(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int,
            x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            runs.add(DrawnRun(text.substring(start, end), x, y, isRtl, paint.typeface))
        }

        override fun drawTextRun(
            text: CharArray, index: Int, count: Int, contextIndex: Int, contextCount: Int,
            x: Float, y: Float, isRtl: Boolean, paint: Paint,
        ) {
            runs.add(DrawnRun(String(text, index, count), x, y, isRtl, paint.typeface))
        }

        /** The characters of the first line from left to right. */
        fun screenText(): String {
            val top = runs.minOf { it.y }
            return runs.filter { it.y == top }.sortedBy { it.x }
                .joinToString("") { if (it.rtl) it.text.reversed() else it.text }
        }
    }

    private fun view() = BakeText(RuntimeEnvironment.getApplication()).also { it.layout(0, 0, 800, 200) }

    private fun run(text: String, family: String = "") = BakeInlineRun(text, family, Color.BLACK, 16f, 400, false, 0, 0f, 24f)

    /** A piece as the core sends it: its range in its run, its place and its own direction. */
    private fun piece(run: Int, start: Int, end: Int, x: Float, rtl: Boolean) = BakeInlineTextFragment(
        x = x, y = 4f, w = 20f, h = 18f, runIndex = run, rtl = rtl, isEllipsis = false,
        baseline = 18f, ascent = 14f, descent = 4f, utf16Start = start, utf16End = end, line = 0,
    )

    private fun draw(view: BakeText): String = RecordingCanvas().also { view.drawBakeText(it) }.screenText()

    @Test
    fun latinTextAndDigitsInAHebrewLineWithAPill() {
        val view = view()
        // "AB 120 " and a pill "GD RTL", right to left.
        view.applyInlinePaint(
            emptyList(),
            listOf(
                piece(0, 0, 2, 180f, true), piece(0, 2, 3, 170f, true),
                piece(0, 3, 6, 140f, false), piece(0, 6, 7, 130f, true),
                piece(1, 0, 2, 100f, true), piece(1, 2, 3, 90f, true), piece(1, 3, 6, 50f, false),
            ),
        )
        view.applyInlineRuns(listOf(run("$AB 120 "), run("$GD RTL")))
        assertEquals("RTL ${GD.reversed()} 120 ${AB.reversed()}", draw(view))
    }

    @Test
    fun hebrewTextInALatinLineWithAPill() {
        val view = view()
        // "ab AB 12 " and a pill "GD", left to right.
        view.applyInlinePaint(
            emptyList(),
            listOf(
                piece(0, 0, 3, 0f, false), piece(0, 3, 5, 110f, true), piece(0, 5, 6, 100f, true),
                piece(0, 6, 8, 80f, false), piece(0, 8, 9, 70f, true), piece(1, 0, 2, 40f, true),
            ),
        )
        view.applyInlineRuns(listOf(run("ab $AB 12 "), run(GD)))
        assertEquals("ab ${GD.reversed()} 12 ${AB.reversed()}", draw(view))
    }

    @Test
    fun theFontsOfARightToLeftPieceFollowEachOtherFromTheRight() {
        val view = view()
        view.applyInlinePaint(emptyList(), listOf(piece(0, 0, 5, 40f, true)))
        view.applyInlineRuns(listOf(run("$AB $GD")))
        view.ensureInlineTextCache()
        val one = view.preparedInlineFragments.single()
        // The same piece with a font for each word.
        view.preparedInlineFragments = listOf(
            PreparedInlineFragment(
                text = one.text, paint = one.paint,
                fontRuns = listOf(BakeFontRun(0, 3, Typeface.SANS_SERIF), BakeFontRun(3, 5, Typeface.SERIF)),
                xPx = one.xPx, baselinePx = one.baselinePx, widthPx = one.widthPx, rtl = one.rtl, argb = one.argb,
                hasUnderline = false, underlineTopPx = 0f, underlineBottomPx = 0f,
                hasStrike = false, strikeTopPx = 0f, strikeBottomPx = 0f,
            ),
        )
        assertEquals("${GD.reversed()} ${AB.reversed()}", draw(view))
    }

    /** A family with one file for Hebrew and one for ASCII, so that " - " takes another font. */
    private fun twoFileFamily(): List<BakeFontFaceRule> {
        val fonts = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "tests/e2e/parity5/fonts") }.first { it.isDirectory }
        return listOf("BakeParityHebrew-Regular.ttf" to 0x590..0x5ff, "BakeParitySans-Regular.ttf" to 0..0x7f)
            .map { (file, range) ->
                BakeFontFaceRule(
                    family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400, italic = false,
                    unicodeRanges = listOf(range), file = File(fonts, file), assetPath = null, assets = null,
                    isVariable = false,
                )
            }
    }

    @Test
    fun anotherFontInTheMiddleOfARightToLeftPieceStartsWhereTheTextLeftOfItEnds() {
        BakeFontRegistry.replaceManifestFontFaces(twoFileFamily())
        try {
            val view = view()
            view.applyInlinePaint(emptyList(), listOf(piece(0, 0, 8, 40f, true)))
            view.applyInlineRuns(listOf(run("$AB - ${GD}\u05d4", "Two Files")))
            val canvas = RecordingCanvas()
            view.drawBakeText(canvas)
            // The end of the text is on the left.
            assertEquals(listOf("${GD}\u05d4", " - ", AB), canvas.runs.map { it.text })
            val (left, middle, right) = canvas.runs
            assertEquals(listOf(true, true, true), canvas.runs.map { it.rtl })
            assertSame(left.typeface, right.typeface)
            assertNotEquals(left.typeface, middle.typeface)
            val density = view.resources.displayMetrics.density
            fun width(run: DrawnRun): Float {
                val paint = TextPaint(view.paint).apply { textSize = 16f * density; typeface = run.typeface }
                return paint.getRunAdvance(run.text, 0, run.text.length, 0, run.text.length, true, run.text.length)
            }
            assertEquals(40f * density, left.x, 0.01f)
            assertEquals(left.x + width(left), middle.x, 0.01f)
            assertEquals(middle.x + width(middle), right.x, 0.01f)
        } finally {
            BakeFontRegistry.replaceManifestFontFaces(emptyList())
        }
    }

    /** The widths of the words `text` draws, from left to right. A gap of 8px ends a word. */
    private fun wordWidths(text: String, direction: Int): List<Int> {
        val view = view()
        view.applyText(text, Color.BLACK, 40f, 400, 0, 0, direction = direction)
        val bitmap = Bitmap.createBitmap(800, 200, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(bitmap))
        val inked = (0 until 800).filter { x -> (0 until 200).any { y -> Color.alpha(bitmap.getPixel(x, y)) > 64 } }
        val words = ArrayList<IntRange>()
        for (x in inked) {
            val last = words.lastOrNull()
            if (last != null && x - last.last <= 8) words[words.lastIndex] = last.first..x else words.add(x..x)
        }
        return words.map { it.last - it.first + 1 }
    }

    /**
     * Without a pill Android orders the text, so the test reads pixels. Every word has another width.
     * Not covered: a left-to-right line that starts with Hebrew. `Canvas.drawText` takes the direction
     * of that line from its first strong letter and not from the CSS direction.
     */
    @Test
    fun mixedLinesWithoutAPill() {
        val long = "$AB$GD\u05d4"
        val want = listOf("WWWW", GD, "888", long).map { wordWidths(it, 0).single() }
        val sorted = want.sorted()
        assertTrue("$want", sorted.zipWithNext().all { (a, b) -> b - a > 6 })
        for ((text, direction) in listOf("$long 888 $GD WWWW" to 1, "WWWW $long 888 $GD" to 0)) {
            val got = wordWidths(text, direction)
            assertEquals("direction $direction: $got", want.size, got.size)
            for ((g, w) in got.zip(want)) assertEquals("direction $direction: $got, want $want", w.toFloat(), g.toFloat(), 2f)
        }
    }
}
