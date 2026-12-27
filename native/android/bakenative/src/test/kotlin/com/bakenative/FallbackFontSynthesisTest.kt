package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import com.bakenative.newer.Fonts29
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

private const val HEBREW = "\u05d0\u05d7\u05d3 \u05e9\u05e0\u05d9\u05d9\u05dd"
/** Without a space, which the first font has. */
private const val WORD = "\u05d0\u05d7\u05d3"
private const val LATIN = "Hamburgefonstiv"
private const val NONE = 0

private val number = AtomicInteger()

/**
 * CSS Fonts 4, `font-synthesis`: `none` allows no synthetic bold and no synthetic slant, also in a font that draws
 * the characters the first font lacks. Android 10 is the first version where a bundle's fonts can be such fonts.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FallbackFontSynthesisTest {
    @get:Rule val core = CoreFontAnswers()

    private val regular = parityFontFile("Sans")
    private val bold = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
    private val hebrew = parityFontFile("Hebrew")

    @After
    fun noDefaultFont() = BakeTypefaceCache.setDefaultFamily(null)

    @After
    fun closeBundle() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    /** A registered family stays for the process, so each test names its own. */
    private fun register(kind: String, vararg files: File): String {
        val family = "$kind ${number.incrementAndGet()}"
        for (file in files) BakeTypefaceCache.registerFont(family, file)
        return family
    }

    /** The font that a text names. What it lacks is drawn in the app's default font. */
    private fun named(family: String, weight: Int, italic: Boolean, synthesis: Int): Typeface =
        BakeTypefaceCache.registeredFont(family, weight, italic, synthesis)!!.typeface!!

    private fun pixels(text: String, typeface: Typeface): List<Int> {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 40f; this.typeface = typeface }
        val bitmap = Bitmap.createBitmap(500, 80, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).drawText(text, 20f, 55f, paint)
        return IntArray(500 * 80).also { bitmap.getPixels(it, 0, 500, 0, 0, 500, 80) }.toList()
    }

    /** The last font draws the text: the file of the test, and not a font of the system that has the letters too. */
    private fun assertDrawnIn(file: File, first: Typeface) {
        val own = pixels(WORD, Typeface.createFromFile(file))
        assertNotEquals("SETUP: the system draws it differently", own, pixels(WORD, Typeface.DEFAULT))
        assertEquals("the app's font draws the text", own, pixels(WORD, first))
    }

    private fun ink(pixels: List<Int>) = pixels.sumOf { it ushr 24 }

    @Test
    fun aRegularFallbackFileIsBoldOnlyWhenTheStyleAllowsIt() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        val first = register("Sans", regular, bold)
        assertDrawnIn(hebrew, named(first, 400, false, FONT_SYNTHESIS_ALL))
        val file = pixels(HEBREW, named(first, 400, false, FONT_SYNTHESIS_ALL))
        assertTrue("SETUP: the text is drawn", ink(file) > 0)
        for (weight in listOf(600, 700, 900)) {
            assertEquals("none at $weight", file, pixels(HEBREW, named(first, weight, false, NONE)))
            assertEquals("style only at $weight", file, pixels(HEBREW, named(first, weight, false, FONT_SYNTHESIS_STYLE)))
            val allowed = ink(pixels(HEBREW, named(first, weight, false, FONT_SYNTHESIS_ALL)))
            assertTrue("allowed at $weight: $allowed of ${ink(file)}", allowed > ink(file) * 1.05)
        }
    }

    @Test
    fun aBoldFallbackFileIsUsedWithoutSynthesis() {
        BakeTypefaceCache.setDefaultFamily(register("Latin", regular, bold))
        val first = register("Hebrew only", hebrew)
        val real = pixels(LATIN, Typeface.createFromFile(bold))
        assertNotEquals("SETUP: the files differ", real, pixels(LATIN, Typeface.createFromFile(regular)))
        assertEquals(real, pixels(LATIN, named(first, 700, false, NONE)))
    }

    @Test
    fun anUprightFallbackFileIsSlantedOnlyWhenTheStyleAllowsIt() {
        val lastFont = listOf(BakeFontFile.InFolder(hebrew.path))
        fun drawn(plain: UnsynthesizedStyle?, italic: Boolean): List<Int> {
            val drawnAs = Fonts29.drawnAs(BakeFontFile.InFolder(regular.path).bytes(), lastFont, plain)
            return pixels(HEBREW, drawnAs(400, italic))
        }
        val file = drawn(null, false)
        assertTrue("SETUP: the text is drawn", ink(file) > 0)
        assertNotEquals("allowed", file, drawn(null, true))
        val plain = UnsynthesizedStyle(400, true, askedWeight = 400, askedItalic = true, keepsWeight = true, keepsSlant = true)
        assertEquals("none", file, drawn(plain, true))
    }

    /** The core measures with the initial value and draws with the style's, so both must be equally wide. */
    @Test
    fun theWidthDoesNotDependOnTheValue() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        val first = register("Sans", regular)
        assertDrawnIn(hebrew, named(first, 400, false, FONT_SYNTHESIS_ALL))
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 40f }
        fun width(text: String, weight: Int, italic: Boolean, synthesis: Int): Float {
            paint.typeface = named(first, weight, italic, synthesis)
            return paint.measureText(text)
        }
        for (text in listOf(LATIN, HEBREW)) {
            for (weight in listOf(400, 600, 700, 900)) for (italic in listOf(false, true)) for (synthesis in 0..2) {
                val measured = width(text, weight, italic, FONT_SYNTHESIS_ALL)
                assertEquals("$text $weight $italic $synthesis", measured, width(text, weight, italic, synthesis), 0f)
            }
        }
        assertNotEquals("SETUP: a real bold file has another width", width(LATIN, 700, false, 0), Paint(paint).apply {
            typeface = Typeface.createFromFile(bold)
        }.measureText(LATIN))
    }

    /** `font-family` finds a font of `registerFont`, whose fallbacks follow the same rule. */
    @Test
    fun aFontOfTheAppFollowsTheRule() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        val family = register("App", regular, bold).lowercase()
        fun drawn(weight: Int, synthesis: Int) =
            pixels(HEBREW, BakeTypefaceCache.registeredFont(family, weight, false, synthesis)!!.typeface!!)
        assertDrawnIn(hebrew, named(family, 400, false, FONT_SYNTHESIS_ALL))
        val file = drawn(400, FONT_SYNTHESIS_ALL)
        assertTrue("SETUP: the text is drawn", ink(file) > 0)
        assertEquals("none", file, drawn(700, NONE))
        assertTrue("allowed", ink(drawn(700, FONT_SYNTHESIS_ALL)) > ink(file) * 1.05)
    }

    /** The first font is an `@font-face` rule of the bundle. Its typeface takes the style of the last font from another place. */
    @Test
    fun aFontFaceRuleOfTheBundleFollowsTheRule() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        BakeFontRegistry.replaceManifestFontFaces(
            listOf(
                BakeFontFaceRule(
                    family = "Brand", familyLower = "brand", weightMin = 400, weightMax = 400, italic = false,
                    unicodeRanges = emptyList(), file = regular, assetPath = null, assets = null, isVariable = false,
                ),
            ),
        )
        fun drawn(weight: Int, italic: Boolean, synthesis: Int) =
            pixels(HEBREW, BakeFontRegistry.resolve(listOf("Brand"), weight, italic, synthesis, HEBREW)!!.primaryTypeface)
        assertDrawnIn(hebrew, BakeFontRegistry.resolve(listOf("Brand"), 400, false, FONT_SYNTHESIS_ALL, WORD)!!.primaryTypeface)
        val file = drawn(400, false, FONT_SYNTHESIS_ALL)
        assertTrue("SETUP: the text is drawn", ink(file) > 0)
        for (weight in listOf(600, 700, 900)) assertEquals("none at $weight", file, drawn(weight, false, NONE))
        assertEquals("none, italic", file, drawn(400, true, NONE))
        assertTrue("allowed", ink(drawn(700, false, FONT_SYNTHESIS_ALL)) > ink(file) * 1.05)
    }
}
