package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * `white-space: nowrap; text-overflow: ellipsis` cuts a text behind the last letter that has room, and a clamp of one line
 * behind a word. The core says which one it is. Every width and every kept text is a row of
 * `docs/design/cut-words/nowrap.cjs`, measured in Chromium 159.0.8154.6 with the same font files at 16px.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextCutAtLetterTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val lines = CoreDecorationLines()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }.first { it.isDirectory }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", File(fonts, "BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun view(
        text: String, width: Int, overflow: Int = CUT, align: Int = 0, spacing: Float = 0f, decoration: Int = 0,
    ): BakeText {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = 16f, weight = 400, maxLines = 1, textAlign = align,
            textDecoration = decoration, textOverflow = overflow, lineHeightPx = 24f, letterSpacingPx = spacing,
        )
        view.applyFrame(0, 0, width, 24)
        return view
    }

    private fun BakeText.picture(): Bitmap =
        Bitmap.createBitmap(width, 24, Bitmap.Config.ARGB_8888).also {
            it.eraseColor(Color.WHITE)
            drawBakeText(Canvas(it))
        }

    /** The text that is drawn. A text that fits is drawn without a layout, and the view can still have one from before. */
    private fun BakeText.shown(): String {
        picture()
        return if (canUseDirectSingleLine) textValue else checkNotNull(staticLayout).text.toString()
    }

    /** The first and the last column with ink. */
    private fun Bitmap.ink(): IntRange {
        val columns = (0 until width).filter { x -> (0 until height).any { y -> (getPixel(x, y) and 0xFF) < 200 } }
        return if (columns.isEmpty()) IntRange.EMPTY else columns.first()..columns.last()
    }

    @Test
    fun aTextOnOneLineIsCutAtALetter() {
        assertEquals("words", "Cache the pro\u2026", view(LIST, 120).shown())
        assertEquals("a space at the cut", "Cache the \u2026", view(LIST, 99).shown())
        assertEquals("long word", "Internation\u2026", view("Internationalization", 100).shown())
        for ((width, kept) in listOf(100 to "Internation", 60 to "Inter", 30 to "I")) {
            assertEquals("long first word, $width", "$kept\u2026", view("Internationalization of apps", width).shown())
        }
        assertEquals("word, long word", "a Internati\u2026", view("a Internationalization", 100).shown())
        assertEquals("letter-spacing", "Cache the \u2026", view(LIST, 120, spacing = 2f).shown())
        assertEquals("narrower letters", "Cache the prod\u2026", view(LIST, 120, spacing = -1f).shown())
        assertEquals("narrower letters, 60px", "Cache \u2026", view(LIST, 60, spacing = -1f).shown())
    }

    /** A drawing measures the text and keeps the width for its layout. A view that was not drawn has none, and asks for it. */
    @Test
    fun theKeptWidthCutsAsANewOne() {
        for (spacing in listOf(-1f, 0f, 2f)) for (width in 8..290 step 3) {
            val drawn = view(LIST, width, spacing = spacing).shown()
            val layout = view(LIST, width, spacing = spacing).ensureLayout(width.toFloat())
            assertEquals("$width px, letter-spacing $spacing", layout.text.toString(), drawn)
            assertEquals("$width px, letter-spacing $spacing: lines", 1, layout.lineCount)
        }
    }

    /** In the box the text fits in one of the two fonts only, so the width in the first font gives a wrong answer. */
    @Test
    fun aFontThatComesAfterTheFirstDrawCutsAnew() {
        val families = listOf(null, "Bake Parity Sans")
        val widths = families.map { family ->
            BakeTypefaceCache.setDefaultFamily(family)
            view(LIST, 1000).also { it.picture() }.measuredDirectW
        }
        assertTrue("SETUP: two widths, $widths", kotlin.math.abs(widths[0] - widths[1]) > 4f)
        val box = (widths.sum() / 2).toInt()
        for ((first, second) in listOf(families, families.reversed())) {
            BakeTypefaceCache.setDefaultFamily(first)
            val view = view(LIST, box)
            val before = view.shown()
            BakeTypefaceCache.setDefaultFamily(second)
            val after = view.shown()
            assertTrue("SETUP: cut in one font only, \"$before\" and \"$after\"", (before == LIST) != (after == LIST))
            val anew = view(LIST, box)
            assertEquals("from $first to $second", anew.shown(), after)
            assertTrue("from $first to $second: the same picture", view.picture().sameAs(anew.picture()))
        }
    }

    @Test
    fun aClampOfOneLineIsCutBehindAWord() {
        for (width in listOf(120, 99)) {
            val kept = view(LIST, width, overflow = 1).shown().removeSuffix("\u2026")
            assertEquals("$width", "Cache the", kept.trimEnd())
        }
    }

    @Test
    fun aLetterWithMarksStaysWhole() {
        val letter = "e\u0301\u0302"
        assertEquals("aaaaaaa${letter.repeat(2)}\u2026", view("aaaaaaa${letter.repeat(6)}", 100).shown())
        // How wide an emoji is depends on the device's font. Where it is cut does not.
        val family = "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66"
        for (width in 20..120 step 7) {
            val kept = view(family.repeat(30), width).shown().removeSuffix("\u2026")
            assertTrue("$width: ${kept.length} characters", kept.isNotEmpty() && kept.length % family.length == 0)
        }
    }

    @Test
    fun theFirstLetterStaysWithoutRoomForTheSign() {
        // The font leaves 0.93 px free before a "C", so its ink does not start in the first column. The same letter
        // that nothing cuts shows where it starts.
        val uncut = view("C", 120, overflow = 0).picture().ink().first
        val atStart = view(LIST, 8).picture()
        for (align in 0..2) {
            assertEquals("22px, align $align", "C\u2026", view(LIST, 22, align = align).shown())
            val narrow = view(LIST, 8, align = align)
            assertEquals("8px, align $align", "C\u2026", narrow.shown())
            assertEquals("8px, align $align: lines", 1, checkNotNull(narrow.staticLayout).lineCount)
            assertEquals("8px, align $align: the letter starts where an uncut one does", uncut, narrow.picture().ink().first)
            assertTrue("8px, align $align: the same picture", narrow.picture().sameAs(atStart))
        }
    }

    /** The line was too long, so there is no free room to share out: it starts at the start edge. */
    @Test
    fun theCutLineStandsAtTheStartEdge() {
        // "Internation" and the sign need 99 px, and the next letter does not fit in the 5 px that are left.
        val word = "Internationalization"
        val start = view(word, 104).picture()
        assertTrue("SETUP: free room, ${start.ink()}", start.ink().last in 96..100)
        for (align in 1..3) assertTrue("align $align", view(word, 104, align = align).picture().sameAs(start))
        // A text that fits still goes where `text-align` says.
        assertTrue("fits", view("Cache", 120, align = 2).picture().ink().first > 60)
    }

    /** As wide as the kept letters and the sign. A line that is not cut is drawn another way, so an edge can differ. */
    @Test
    fun theDrawnLettersAreTheKeptOnes() {
        for (decoration in 0..2) {
            val cut = view(LIST, 120, decoration = decoration).picture().ink()
            val typed = view("Cache the pro\u2026", 120, overflow = 0, decoration = decoration).picture().ink()
            assertEquals("decoration $decoration, left", typed.first.toFloat(), cut.first.toFloat(), 1f)
            assertEquals("decoration $decoration, right", typed.last.toFloat(), cut.last.toFloat(), 1f)
        }
    }

    @Test
    fun aTextInSeveralFontsIsMeasuredInItsOwnFonts() {
        fun face(family: String, file: String, range: IntRange) = BakeFontFaceRule(
            family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
            unicodeRanges = listOf(range), file = File(fonts, file), assetPath = null, assets = null, isVariable = false,
        )
        BakeFontRegistry.replaceManifestFontFaces(
            listOf(
                face("Two", "BakeParitySans-Regular.ttf", 0..0x2fff),
                face("Two", "BakeParityHebrew-Regular.ttf", 0x590..0x5ff),
            ),
        )
        try {
            val view = BakeText(RuntimeEnvironment.getApplication())
            view.applyText(
                str = "\u05e9\u05dc\u05d5\u05dd \u05dc\u05db\u05dc \u05d4\u05d9\u05dc\u05d3\u05d9\u05dd \u05d1\u05d2\u05df \u05e9\u05dc\u05d5\u05dd",
                argb = Color.BLACK, fontSizePx = 16f, weight = 400, maxLines = 1, textAlign = 0, textOverflow = CUT,
                lineHeightPx = 24f, direction = 1,
            )
            view.applyTextExtras("Two", FONT_SYNTHESIS_ALL, "")
            view.applyFrame(0, 0, 100, 24)
            assertEquals("\u05e9\u05dc\u05d5\u05dd \u05dc\u05db\u05dc \u05d4\u05d9\u2026", view.shown())
            assertTrue("it starts at the right edge: ${view.picture().ink()}", view.picture().ink().last >= 97)
        } finally {
            BakeFontRegistry.replaceManifestFontFaces(emptyList())
        }
    }

    /** Every length of room and every guess, against a search from the start. */
    @Test
    fun theLongestPartThatFitsIsFound() {
        val text = "ab e\u0301\u0302\ud83d\udc4d\ud83c\udffdcd \ud55c\uae00z"
        val ends = listOf(1, 2, 3, 6, 10, 11, 12, 13, 14, 15, 16)
        assertEquals("SETUP: the last letter ends the text", text.length, ends.last())
        for (room in 0..text.length + 1) for (guess in 0..text.length + 1) {
            val expected = ends.lastOrNull { it <= room } ?: ends.first()
            assertEquals("room $room, guess $guess", expected, lettersThatFit(text, guess) { it <= room })
        }
        assertEquals("no text", 0, lettersThatFit("", 0) { true })
    }

    private companion object {
        /** "\u2026", cut at a letter: what the core sends for `nowrap` with `text-overflow: ellipsis`. */
        const val CUT = 1 or 4
        const val LIST = "Cache the product list and more"
    }
}
