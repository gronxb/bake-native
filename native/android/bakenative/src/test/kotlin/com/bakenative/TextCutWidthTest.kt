package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * How many letters stay in front of a `…`, in boxes whose width is a number and not measured. At 40 px the advances in
 * the two font files give "H .H \u05e9\u05dc\u05d5\u05dd…" 216.8 px, with the `…` of the first font (40 px).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextCutWidthTest {
    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    @Before
    fun twoFiles() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", File(fonts, "BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
        BakeFontRegistry.replaceManifestFontFaces(
            listOf("BakeParitySans-Regular.ttf" to 0..0x7f, "BakeParityHebrew-Regular.ttf" to 0x590..0x5ff)
                .map { (file, range) ->
                    BakeFontFaceRule(
                        family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                        italic = false, unicodeRanges = listOf(range), file = File(fonts, file), assetPath = null,
                        assets = null, isVariable = false,
                    )
                },
        )
    }

    @After
    fun noFiles() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    private fun cut(width: Float): String {
        val frame = ceil(width).toInt()
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = "H .H \u05e9\u05dc\u05d5\u05dd HHHHHHHH", argb = Color.BLACK, fontSizePx = 40f, weight = 400,
            maxLines = 1, textAlign = 0, textOverflow = 1, insetRightPx = frame - width,
        )
        view.applyTextExtras("Two Files", FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, frame, 400)
        view.drawBakeText(Canvas(Bitmap.createBitmap(frame, 400, Bitmap.Config.ARGB_8888)))
        return checkNotNull(view.staticLayout).text.toString().replace("\u200B", "")
    }

    /** The box of the older test: the measured width of the word with a `…`, and 4 px. For the report, not a check. */
    @Before
    fun printTheMeasuredBox() {
        twoFiles()
        val density = RuntimeEnvironment.getApplication().resources.displayMetrics.density
        for (text in listOf("H .H \u05e9\u05dc\u05d5\u05dd", "H .H \u05e9\u05dc\u05d5\u05dd\u2026")) {
            val packed = BakeTextMeasurer(density)
                .measureStyled("Two Files", text, 40f / density, 400, false, 0, -1f, FONT_SYNTHESIS_ALL)
            println("MEASURED density=$density \"$text\" ${Float.fromBits((packed ushr 32).toInt()) * density} px")
        }
    }

    @Test
    fun theWholeWordStaysWhenItFitsWithTheSign() = assertEquals("H .H \u05e9\u05dc\u05d5\u05dd\u2026", cut(221f))

    @Test
    fun aLetterGoesWhenTheWordDoesNotFitWithTheSign() = assertEquals("H .H \u05e9\u05dc\u05d5\u2026", cut(207f))
}
