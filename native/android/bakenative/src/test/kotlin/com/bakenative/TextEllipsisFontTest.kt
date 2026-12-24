package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.Spanned
import android.text.style.TypefaceSpan
import java.io.File
import kotlin.math.ceil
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
        listOf("BakeParitySans-Regular.ttf" to 0..0x7f, "BakeParityHebrew-Regular.ttf" to 0x590..0x5ff)
            .map { (file, range) ->
                BakeFontFaceRule(
                    family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                    italic = false, unicodeRanges = listOf(range), file = File(fonts, file), assetPath = null,
                    assets = null, isVariable = false,
                )
            },
    )

    @After
    fun noFiles() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    /** [text] on one line that ends in `…`, in a box 4 px wider than [fits] with a `…`. */
    private fun cut(text: String, fits: String): Spanned {
        val density = RuntimeEnvironment.getApplication().resources.displayMetrics.density
        val packed = BakeTextMeasurer(density)
            .measureStyled("Two Files", "$fits\u2026", SIZE / density, 400, false, 0, -1f, FONT_SYNTHESIS_ALL)
        val width = Float.fromBits((packed ushr 32).toInt()) * density + 4f
        val frame = ceil(width).toInt()
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = 1, textAlign = 0,
            textOverflow = 1, insetRightPx = frame - width,
        )
        view.applyTextExtras("Two Files", FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, frame, 400)
        view.drawBakeText(Canvas(Bitmap.createBitmap(frame, 400, Bitmap.Config.ARGB_8888)))
        return checkNotNull(view.staticLayout).text as Spanned
    }

    private fun Spanned.fontAt(index: Int): Typeface? =
        getSpans(index, index + 1, TypefaceSpan::class.java).single().typeface

    // No spaces: the host ends the line at a space before it cuts a word. The boxes are 164 and 181 px wide. One letter
    // more needs 186 and 207 px, by the advances of the fonts.
    @Test
    fun aCutInAHebrewWordAfterLatin() {
        val text = cut("HH\u05e9\u05dc\u05d5\u05dd\u05e9\u05dc\u05d5\u05dd", fits = "HH\u05e9\u05dc\u05d5")
        val shown = text.toString()
        assertTrue("SETUP: cut behind a Hebrew letter: $shown", Regex("HH[\u05d0-\u05ea]+\u2026").matches(shown))
        assertSame("the font of the \u2026 is that of the first letter", text.fontAt(0), text.fontAt(text.length - 1))
    }

    @Test
    fun aCutInALatinWordAfterHebrew() {
        val text = cut("\u05e9\u05dcHHHHHHHH", fits = "\u05e9\u05dcHHH")
        val shown = text.toString()
        assertTrue("SETUP: cut behind an H: $shown", Regex("[\u05d0-\u05ea]+H+\u2026").matches(shown))
        assertSame("the font of the \u2026 is that of the H", text.fontAt(text.length - 2), text.fontAt(text.length - 1))
    }

    private companion object {
        const val SIZE = 40f
    }
}
