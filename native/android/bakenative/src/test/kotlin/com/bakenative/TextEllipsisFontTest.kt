package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.Spanned
import android.text.style.TypefaceSpan
import java.io.File
import org.junit.After
import org.junit.Assert.assertSame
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
 * The `…` of a cut text is in the first font of the block, whatever the font of the letter it replaces.
 * Measured in Chromium 159 at 1, 2, 2.625 and 3 device pixels per px, for `text-overflow` and `-webkit-line-clamp`, in
 * tests/e2e/parity5/ellipsis-font-probe.mjs: at 24 px the sign is 24 px wide, as in the first font, and not 14.4 px, as
 * in the second one, and no pixel differs. (Without a `…` in the first font Chromium draws three of its full stops.)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextEllipsisFontTest {
    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    @Before
    fun twoFiles() = BakeFontRegistry.replaceManifestFontFaces(
        // Sans may draw its own U+2026, as in the probe: without that Chromium draws three full stops.
        listOf(
            "BakeParitySans-Regular.ttf" to listOf(0..0x7f, 0x2026..0x2026),
            "BakeParityHebrew-Regular.ttf" to listOf(0x590..0x5ff),
        )
            .map { (file, ranges) ->
                BakeFontFaceRule(
                    family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                    italic = false, unicodeRanges = ranges, file = File(fonts, file), assetPath = null,
                    assets = null, isVariable = false,
                )
            },
    )

    @After
    fun noFiles() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    /** [text] on one line that ends in `…`, in a box of [width] device px. A measured box would move with a fault. */
    private fun cut(text: String, width: Int): Spanned {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = 1, textAlign = 0,
            textOverflow = 1,
        )
        view.applyTextExtras("Two Files", FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, width, 400)
        view.drawBakeText(Canvas(Bitmap.createBitmap(width, 400, Bitmap.Config.ARGB_8888)))
        return checkNotNull(view.staticLayout).text as Spanned
    }

    private fun Spanned.fontAt(index: Int): Typeface? =
        getSpans(index, index + 1, TypefaceSpan::class.java).single().typeface

    // No spaces: the host ends the line at a space before it cuts a word. By the advances of the fonts the cut texts
    // need 160.4 and 177.4 px, and 187.7 and 206.6 px with one letter more.
    @Test
    fun aCutInAHebrewWordAfterLatin() {
        val text = cut("HH\u05e9\u05dc\u05d5\u05dd\u05e9\u05dc\u05d5\u05dd", width = 164)
        val shown = text.toString()
        assertTrue("SETUP: cut behind a Hebrew letter: $shown", Regex("HH[\u05d0-\u05ea]+\u2026").matches(shown))
        assertSame("the font of the \u2026 is that of the first letter", text.fontAt(0), text.fontAt(text.length - 1))
    }

    @Test
    fun aCutInALatinWordAfterHebrew() {
        val text = cut("\u05e9\u05dcHHHHHHHH", width = 181)
        val shown = text.toString()
        assertTrue("SETUP: cut behind an H: $shown", Regex("[\u05d0-\u05ea]+H+\u2026").matches(shown))
        assertSame("the font of the \u2026 is that of the H", text.fontAt(text.length - 2), text.fontAt(text.length - 1))
    }

    private companion object {
        const val SIZE = 40f
    }
}
