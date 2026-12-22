package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

private const val SHALOM = "\u05e9\u05dc\u05d5\u05dd"
private const val OLAM = "\u05e2\u05d5\u05dc\u05dd"
private const val SALAM = "\u0633\u0644\u0627\u0645"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeVisualRunsTest {
    private val fonts = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }.first { it.isDirectory }

    private fun font(name: String): Typeface = Typeface.createFromFile(File(fonts, "BakeParity$name-Regular.ttf"))

    /** Each part of the text with its own font. */
    private fun runs(vararg parts: Pair<String, Typeface>): Pair<String, List<BakeFontRun>> {
        var at = 0
        return parts.joinToString("") { it.first } to parts.map { (part, face) -> BakeFontRun(at, at + part.length, face).also { at = it.end } }
    }

    private fun view(text: String, runs: List<BakeFontRun>?, face: Typeface, width: Int, rtl: Boolean): BakeText {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(text, Color.BLACK, 40f, 400, 0, 0, direction = if (rtl) 1 else 0)
        view.layoutParams = FrameLayout.LayoutParams(width, 200)
        view.layout(0, 0, width, 200)
        view.refreshFontIfNeeded()
        view.paint.typeface = face
        view.resolvedRuns = runs
        view.layoutDirty = true
        view.directMeasuredWidthPx = -1
        return view
    }

    private fun draw(view: BakeText): Bitmap =
        Bitmap.createBitmap(view.width, 200, Bitmap.Config.ARGB_8888).also { view.drawBakeText(Canvas(it)) }

    /** The ink of each column, so the place of every word counts. */
    private fun ink(bitmap: Bitmap): List<Int> =
        (0 until bitmap.width).map { x -> (0 until bitmap.height).sumOf { y -> Color.alpha(bitmap.getPixel(x, y)) } }

    private fun assertSamePlaces(name: String, expected: Bitmap, actual: Bitmap) {
        val a = ink(expected)
        val b = ink(actual)
        assertTrue(name, a.sum() > 0)
        // Splitting one text into runs may move a glyph by a part of a pixel.
        val moved = a.indices.sumOf { x -> kotlin.math.abs(a.take(x + 1).sum() - b.take(x + 1).sum()).toLong() } / a.sum().toDouble()
        assertTrue("$name: the ink moved by $moved px", moved < 1.0)
    }

    /** The same font in every run must look like the text without runs, which Android orders itself. */
    @Test
    fun runsOfOneFontLookLikeTheWholeText() {
        val face = font("Hebrew")
        for (words in listOf(
            listOf("a ", SHALOM, " ", OLAM, " b"),
            listOf(SHALOM, " ", OLAM),
            listOf("(", SHALOM, ") 12 ", OLAM, "."),
            listOf("only ", "latin"),
        )) for (rtl in listOf(false, true)) {
            val (text, runs) = runs(*words.map { it to face }.toTypedArray())
            val whole = draw(view(text, null, face, 700, rtl))
            assertSamePlaces("$text rtl=$rtl", whole, draw(view(text, runs, face, 700, rtl)))
        }
    }

    @Test
    fun theOrderIsStoredWithTheLayoutAndOnlyWhereItIsNeeded() {
        val face = font("Hebrew")
        val (text, runs) = runs("a " to face, SHALOM to face, " " to face, OLAM to face)
        val view = view(text, runs, face, 700, rtl = false)
        draw(view)
        val stored = view.visualLines
        draw(view)
        assertSame(stored, view.visualLines)
        val (latin, latinRuns) = runs("smile \ud83d\ude00 " to face, "again" to face)
        val plain = view(latin, latinRuns, face, 700, rtl = false)
        draw(plain)
        assertNull(plain.visualLines)
    }

    @Test
    fun runsAreInScreenOrder() {
        val face = Typeface.DEFAULT
        val (text, runs) = runs("a " to face, SHALOM to face, " " to face, SALAM to face, " b" to face)
        fun order(start: Int, end: Int) =
            visualRuns(BakeLevels(text), start, end, runs)?.map { text.substring(it.start, it.end) to it.rtl }
        assertEquals(
            listOf("a " to false, SALAM to true, " " to true, SHALOM to true, " b" to false),
            order(0, text.length),
        )
        // Two lines: each keeps its own words.
        assertEquals(listOf("a " to false, SHALOM to true), order(0, 6))
        assertNull(visualRuns(BakeLevels("a b"), 0, 3, listOf(BakeFontRun(0, 3, face))))
    }

    @Test
    fun paragraphsDoNotShareLevels() {
        val face = Typeface.DEFAULT
        val text = "a\n\n$SHALOM b"
        val runs = listOf(BakeFontRun(0, 7, face), BakeFontRun(7, 9, face))
        assertNull(visualRuns(BakeLevels(text), 0, 1, runs))
        assertNull(visualRuns(BakeLevels(text), 2, 2, runs))
        assertEquals(listOf(SHALOM, " b"), visualRuns(BakeLevels(text), 3, 9, runs)!!.map { text.substring(it.start, it.end) })
    }

    @Test
    fun onlyRightToLeftTextNeedsTheOrder() {
        for (text in listOf("", "Hello", "\ud83d\ude00 \ud83d\udc68\u200d\ud83d\udc69", "\u65e5\u672c \ud55c\uae00")) assertFalse(text, mayNeedBidi(text))
        for (text in listOf(SHALOM, SALAM, "\u202e", "\ufb2a", "\ud83a\udd00")) assertTrue(text, mayNeedBidi(text))
    }

    /** The first and the last character of each range, and their neighbours outside it. */
    @Test
    fun theRangesOfRightToLeftTextEndWhereTheyShould() {
        val ranges = listOf(
            0x0590..0x08ff, 0x200f..0x200f, 0x202a..0x202e, 0x2066..0x2069, 0xd802..0xd803, 0xd83a..0xd83b,
            0xfb1d..0xfdff, 0xfe70..0xfeff,
        )
        // The ranges that are left early.
        val without = listOf(0x0900..0x200e, 0x2070..0xd801)
        for (range in ranges + without) {
            for (code in listOf(range.first - 1, range.first, range.last, range.last + 1)) {
                val expected = ranges.any { code in it }
                assertEquals("U+%04X".format(code), expected, mayNeedBidi("a" + code.toChar() + "b"))
            }
        }
    }

    @Test
    fun onlyTheAskedPartIsRead() {
        val text = "ab$SHALOM" + "cd"
        assertFalse(mayNeedBidi(text, 0, 2))
        assertTrue(mayNeedBidi(text, 0, 3))
        assertTrue(mayNeedBidi(text, 5, 6))
        assertFalse(mayNeedBidi(text, 6, 8))
    }

    /** Writes the images for the comparison with Chromium: -Dbake.images=<folder>, or the module's build folder. */
    @Test
    fun threeFontsInOneLine() {
        val sans = font("Sans")
        val (text, runs) = runs("one " to sans, SHALOM to font("Hebrew"), " " to sans, SALAM to font("Arabic"), " two" to sans)
        val folder = File(System.getProperty("bake.images") ?: "build/images").apply { mkdirs() }
        for (rtl in listOf(false, true)) {
            val bitmap = draw(view(text, runs, sans, 500, rtl))
            FileOutputStream(File(folder, "font-runs-${if (rtl) "rtl" else "ltr"}.png")).use {
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
            assertTrue(ink(bitmap).sum() > 0)
        }
    }
}
