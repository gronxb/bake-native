package com.bakenative

import android.graphics.Color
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

/** A text that is not cut is as wide as the core was told, also when `font-synthesis` forbids a made bold or slant. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FontSynthesisWidthTest {
    @get:Rule val core = CoreFontAnswers()

    @Before
    fun fonts() = BakeFontRegistry.replaceManifestFontFaces(
        listOf(
            BakeFontFaceRule(
                family = "Regular only", familyLower = "regular only", weightMin = 400, weightMax = 400, italic = false,
                unicodeRanges = emptyList(), file = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"),
                assetPath = null, assets = null, isVariable = false,
            ),
        ),
    )

    @After
    fun noFonts() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    /** One px in 40 px letters: the ways to round a width differ by less. */
    private fun check(families: String, measured: (BakeTextMeasurer, Boolean) -> Float) {
        val wrong = ArrayList<String>()
        for (synthesis in 0..FONT_SYNTHESIS_ALL) for (italic in listOf(false, true)) {
            val view = BakeText(RuntimeEnvironment.getApplication())
            view.applyText(
                str = TEXT, argb = Color.BLACK, fontSizePx = 40f, weight = 700, maxLines = 0, textAlign = 0, italic = italic,
            )
            view.applyTextExtras(families, synthesis, "")
            val drawn = view.paint.measureText(TEXT)
            val told = measured(BakeTextMeasurer(1f), italic)
            val row = "\"$families\" synthesis $synthesis italic $italic: measured $told, drawn $drawn"
            println("WIDTH $row")
            if (kotlin.math.abs(told - drawn) > 1f) wrong += row
        }
        assertEquals("the measured and the drawn width", emptyList<String>(), wrong)
    }

    /** What a text with texts inside is measured with. */
    private fun ofParts(families: String) = check(families) { measurer, italic ->
        measurer.runAdvances(families, TEXT, 40f, 700, italic, false, 0).take(TEXT.length).sum()
    }

    @Test
    fun aPartInTheDefaultFont() = ofParts("")

    @Test
    fun aPartInAFontWithOneFace() = ofParts("Regular only")

    private companion object {
        const val TEXT = "Hamburgefonstiv and more words"
    }
}
