package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val HEBREW = "\u05d0\u05d7\u05d3"
private const val ARABIC = "\u0628"
private const val KOREAN = "\uad6d"
private const val ICON = "\ue001"
private const val SIZE = 40f

private val number = AtomicInteger()

/** A copy of [font] whose only character is U+E001, drawn with the glyph 5 of the file: a font of icons. */
internal fun iconFont(font: File, to: File): File {
    val bytes = font.readBytes()
    val data = ByteBuffer.wrap(bytes)
    val cmap = (0 until data.getShort(4)).map { 12 + 16 * it }.first { String(bytes, it, 4) == "cmap" }
    val table = data.getInt(cmap + 8)
    check(data.getInt(cmap + 12) >= 40)
    data.putInt(cmap + 12, 40)
    data.position(table)
    for (value in listOf(0, 1, 3, 10)) data.putShort(value.toShort())
    data.putInt(12)
    for (value in listOf(12, 0)) data.putShort(value.toShort())
    for (value in listOf(28, 0, 1, 0xe001, 0xe001, 5)) data.putInt(value)
    return to.apply { writeBytes(bytes) }
}

/**
 * CSS Fonts 4, font matching: a character takes the first family of `font-family` that has it, then the app's default
 * font, then the system's fonts. A font of the app that the list does not name is never used, also not for an icon.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NamedFontsOnlyTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = TemporaryFolder()

    private val sans = parityFontFile("Sans")
    private val hebrew = parityFontFile("Hebrew")
    private val arabic = parityFontFile("Arabic")

    // A registered family keeps its place in the process, so every test has names of its own.
    private fun register(kind: String, file: File): String =
        "${javaClass.simpleName} $kind ${number.incrementAndGet()}".also { BakeTypefaceCache.registerFont(it, file) }

    /** The bundle declares one family, "Brand". */
    private fun declareBrand(
        file: File = sans, weight: Int = 400, italic: Boolean = false, variable: Boolean = false, ranges: List<IntRange> = emptyList(),
    ) = BakeFontRegistry.replaceManifestFontFaces(
        listOf(
            BakeFontFaceRule(
                family = "Brand", familyLower = "brand", weightMin = weight, weightMax = weight, italic = italic,
                unicodeRanges = ranges, file = file, assetPath = null, assets = null, isVariable = variable,
            ),
        ),
    )

    @After
    fun closeBundle() {
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
    }

    private fun pixels(draw: (Canvas, Paint) -> Unit): List<Int> {
        val bitmap = Bitmap.createBitmap(300, 80, Bitmap.Config.ARGB_8888)
        draw(Canvas(bitmap), Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = SIZE })
        return IntArray(300 * 80).also { bitmap.getPixels(it, 0, 300, 0, 0, 300, 80) }.toList()
    }

    /** [text] in the font of the file, which has no other font of the app behind it. */
    private fun inFile(file: File, text: String): List<Int> = inTypeface(Typeface.createFromFile(file), text)

    private fun inTypeface(typeface: Typeface, text: String): List<Int> =
        pixels { canvas, paint -> canvas.drawText(text, 20f, 55f, paint.apply { this.typeface = typeface }) }

    /** [text], which is in one font, as a text with this list draws it. */
    private fun drawn(
        families: List<String>, text: String, weight: Int = 400, synthesis: Int = FONT_SYNTHESIS_ALL, italic: Boolean = false,
    ): List<Int> {
        val font = BakeFontRegistry.resolve(families, weight, italic, synthesis, text)
        assertTrue("SETUP: one font", (font?.runs?.size ?: 1) == 1)
        return inTypeface(font?.runs?.single()?.typeface ?: font?.primaryTypeface ?: BakeTypefaceCache.get(weight, italic, synthesis), text)
    }

    private fun measured(families: List<String>, text: String): Float =
        BakeTextMeasurer(1f).runAdvances(families.joinToString(","), text, SIZE, 400, false, false, 0)[0]

    @Test
    fun theFontsAreToldApart() {
        assertNotEquals("Hebrew", inFile(hebrew, HEBREW), inFile(sans, HEBREW))
        assertNotEquals("Arabic", inFile(arabic, ARABIC), inFile(sans, ARABIC))
    }

    @Test
    fun aFontThatIsNotNamedIsNotUsed() {
        register("Hebrew", hebrew)
        declareBrand()
        assertEquals(inFile(sans, HEBREW), drawn(listOf("Brand"), HEBREW))
    }

    @Test
    fun aRegisteredFontTakesNoOtherOne() {
        register("Hebrew", hebrew)
        assertEquals(inFile(sans, HEBREW), drawn(listOf(register("Own", sans)), HEBREW))
    }

    @Test
    fun theDefaultFontTakesNoOtherOne() {
        register("Hebrew", hebrew)
        BakeTypefaceCache.setDefaultFamily(register("Default", sans))
        assertEquals(inFile(sans, HEBREW), drawn(emptyList(), HEBREW))
    }

    /** The control of the tests above. */
    @Test
    fun theSameFontIsUsedWhenItIsNamed() {
        val named = register("Hebrew", hebrew)
        declareBrand()
        assertEquals(inFile(hebrew, HEBREW), drawn(listOf("Brand", named), HEBREW))
        BakeTypefaceCache.setDefaultFamily(register("Default", sans))
        assertEquals("after the default font", inFile(hebrew, HEBREW),
            drawn(listOf(BakeTypefaceCache.currentDefaultFamily(), named), HEBREW))
    }

    @Test
    fun theDefaultFontComesAfterTheNamedOnes() {
        register("Arabic", arabic)
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        declareBrand()
        val own = register("Own", sans)
        for (families in listOf(listOf("Brand"), listOf(own), listOf("Brand", own))) {
            assertEquals("$families", inFile(hebrew, HEBREW), drawn(families, HEBREW))
        }
        assertEquals("no other font comes after it", inFile(sans, ARABIC), drawn(listOf("Brand"), ARABIC))
    }

    /**
     * Before Android 12 the characters of `monospace` are read from the phone's own files, which a JVM does not have. There
     * the font of the system also counts its fallbacks. `SecondFontFamilyDeviceTest` checks the files on a phone.
     */
    @Config(sdk = [34])
    @Test
    fun theDefaultFontComesAfterAFontOfTheSystem() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        assertEquals(false, BakeSystemFonts.glyphs("monospace", Typeface.MONOSPACE)?.has(HEBREW[0].code))
        assertEquals(inFile(hebrew, HEBREW), drawn(listOf("monospace"), HEBREW))
    }

    @Test
    fun aNamedFontComesBeforeTheDefaultOne() {
        BakeTypefaceCache.setDefaultFamily(register("Default", sans))
        val own = register("Own", repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf"))
        assertEquals(inFile(repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf"), "HI"), drawn(listOf(own), "HI"))
    }

    @Test
    fun anotherDefaultFontIsUsedAtOnce() {
        declareBrand()
        val first = register("Hebrew", hebrew)
        assertEquals("none", inFile(sans, HEBREW), drawn(listOf("Brand"), HEBREW))
        BakeTypefaceCache.setDefaultFamily(first)
        assertEquals("set", inFile(hebrew, HEBREW), drawn(listOf("Brand"), HEBREW))
        BakeTypefaceCache.setDefaultFamily(null)
        assertEquals("taken away", inFile(sans, HEBREW), drawn(listOf("Brand"), HEBREW))
    }

    @Test
    fun aFontOfIconsHasToBeNamed() {
        val file = iconFont(repositoryFile("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf"), folder.newFile("icons.ttf"))
        fun width(typeface: Typeface) = Paint(Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
            .apply { textSize = SIZE; this.typeface = typeface }.getRunAdvance(ICON, 0, 1, 0, 1, false, 1)
        val icon = width(Typeface.createFromFile(file))
        val system = width(Typeface.DEFAULT)
        assertTrue("SETUP: $icon and $system", kotlin.math.abs(icon - system) > 1)
        val icons = register("Icons", file)
        assertEquals("not named", system, measured(emptyList(), ICON), 0.01f)
        assertEquals("named", icon, measured(listOf(icons), ICON), 0.01f)
        declareBrand()
        assertEquals("named second", icon, measured(listOf("Brand", icons), ICON), 0.01f)
        assertEquals("not named after another font", width(Typeface.createFromFile(sans)), measured(listOf("Brand"), ICON), 0.01f)
    }

    /** The width that the core gets is the one of the font that draws the text. */
    @Test
    fun theDefaultFontIsMeasuredAsItIsDrawn() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        declareBrand()
        val own = Paint(Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
            .apply { textSize = SIZE; typeface = Typeface.createFromFile(hebrew) }.getRunAdvance(HEBREW, 0, 1, 0, 1, true, 1)
        assertEquals(own, measured(listOf("Brand"), HEBREW), 0.01f)
    }

    /** `font-weight` picks the file of each family by itself: a bold text takes the bold file of the default font, too. */
    @Test
    fun theDefaultFontHasTheWeightOfTheText() {
        val bold = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
        val family = register("Default", sans)
        BakeTypefaceCache.registerFont(family, bold)
        BakeTypefaceCache.setDefaultFamily(family)
        for (first in listOf(400, 700)) {
            declareBrand(hebrew, first)
            for (synthesis in listOf(0, FONT_SYNTHESIS_ALL)) {
                assertEquals("bold, $first $synthesis", inFile(bold, "HI"), drawn(listOf("Brand"), "HI", 700, synthesis))
                assertEquals("regular, $first $synthesis", inFile(sans, "HI"), drawn(listOf("Brand"), "HI", 400, synthesis))
            }
        }
    }

    /** The first font has a bold file and the default one has none: `font-synthesis` decides about that one alone. */
    @Test
    fun theDefaultFontIsMadeBoldWhenTheFirstOneIsNot() {
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        declareBrand(repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf"), 700)
        fun ink(pixels: List<Int>) = pixels.sumOf { it ushr 24 }
        val file = inFile(hebrew, HEBREW)
        assertEquals("forbidden", file, drawn(listOf("Brand"), HEBREW, 700, 0))
        assertTrue("allowed", ink(drawn(listOf("Brand"), HEBREW, 700, FONT_SYNTHESIS_ALL)) > ink(file) * 1.05)
        assertEquals("the first font stays as it is", inFile(repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf"), "HI"),
            drawn(listOf("Brand"), "HI", 700, FONT_SYNTHESIS_ALL))
    }

    /** A bold Latin file needs no synthetic bold, but the Korean behind it is the bold one of the system, as in a browser. */
    @Config(sdk = [29, 34])
    @Test
    fun theSystemsFontHasTheStyleOfTheText() {
        fun system(weight: Int, italic: Boolean) = inTypeface(Typeface.create(Typeface.DEFAULT, weight, italic), KOREAN)
        val plain = system(400, false)
        for ((weight, italic) in listOf(700 to false, 400 to true)) {
            assertNotEquals("SETUP: the system has one look, $weight $italic", plain, system(weight, italic))
        }
        val bold = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
        val variable = repositoryFile("packages/core/fonts/Geist-Variable.ttf")
        val wrong = ArrayList<String>()
        fun check(name: String, weight: Int, italic: Boolean) {
            if (drawn(listOf("Brand"), KOREAN, weight, italic = italic) != system(weight, italic)) wrong.add("$name $weight $italic")
        }
        for (weight in listOf(300, 400, 500, 600, 700, 900)) {
            for (italic in listOf(false, true)) {
                declareBrand(if (weight < 600) sans else bold, weight, italic)
                check("own file", weight, italic)
                declareBrand(variable, weight, italic, variable = true)
                check("variable file", weight, italic)
                declareBrand()
                check("only a regular file", weight, italic)
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** Android 9 reads the weight in the file, and one variable file has every weight. */
    @Config(sdk = [28])
    @Test
    fun theSystemsFontIsBoldBehindAVariableFontOnAndroid9() {
        val variable = repositoryFile("packages/core/fonts/Geist-Variable.ttf")
        fun system(weight: Int) = inTypeface(Typeface.create(Typeface.DEFAULT, weight, false), KOREAN)
        assertNotEquals("SETUP: the system has one look", system(400), system(700))
        for (weight in listOf(400, 700, 900)) {
            declareBrand(variable, weight, variable = true)
            val own = Typeface.Builder(variable).setFontVariationSettings("'wght' $weight").build()
            assertEquals("the first font, $weight", inTypeface(own, "HI"), drawn(listOf("Brand"), "HI", weight))
            assertEquals("the system's font, $weight", system(weight), drawn(listOf("Brand"), KOREAN, weight))
            assertEquals("no synthesis, $weight", system(400), drawn(listOf("Brand"), KOREAN, weight, 0))
        }
    }

    /** What the first font draws does not change with the style that the system's font gets. */
    @Test
    fun theFirstFontStaysAsItsFileIs() {
        val bold = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
        for (italic in listOf(false, true)) {
            for ((file, weight) in listOf(sans to 400, sans to 500, bold to 600, bold to 700, bold to 900)) {
                declareBrand(file, weight, italic)
                assertEquals("$weight $italic", inFile(file, "HI"), drawn(listOf("Brand"), "HI", weight, italic = italic))
            }
        }
    }

    /** `system-ui` is a font like the others: what it has it draws, and an app font behind it draws only the rest. */
    @Test
    fun theSystemsFontInFrontDrawsWhatItHas() {
        val named = register("Hebrew", hebrew)
        declareBrand()
        for (default in listOf(null, named)) {
            BakeTypefaceCache.setDefaultFamily(default)
            for (first in listOf("system-ui", "sans-serif")) {
                assertEquals("$first $default", inTypeface(Typeface.DEFAULT, "HI"), drawn(listOf(first, "Brand"), "HI"))
            }
        }
        BakeTypefaceCache.setDefaultFamily(null)
        val icons = register("Icons", iconFont(repositoryFile("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf"), folder.newFile("icons.ttf")))
        for (first in listOf("system-ui", "sans-serif")) {
            assertEquals("$first, an icon", measured(listOf(icons), ICON), measured(listOf(first, icons), ICON), 0.01f)
        }
        assertNull("only the system's font: nothing is looked at", BakeFontRegistry.resolve(listOf("system-ui", "sans-serif"), 400, false, FONT_SYNTHESIS_ALL, "HI $KOREAN"))
    }

    /** `unicode-range` holds when the list has one font: that file has an "I", but may not draw it. */
    @Test
    fun aCharacterOutOfTheRangeIsNotDrawnInThatFont() {
        val bold = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf")
        val system = inTypeface(Typeface.DEFAULT, "I")
        assertEquals("SETUP: three looks", 3, setOf(inFile(sans, "I"), inFile(bold, "I"), system).size)
        val default = register("Default", bold)
        for (ranges in listOf(listOf(0x48..0x48), listOf(0x20..0x20, 0x48..0x48))) {
            declareBrand(ranges = ranges)
            BakeTypefaceCache.setDefaultFamily(null)
            assertEquals("$ranges, the system's font", system, drawn(listOf("Brand"), "I"))
            assertEquals("$ranges, in the range", inFile(sans, "H"), drawn(listOf("Brand"), "H"))
            BakeTypefaceCache.setDefaultFamily(default)
            assertEquals("$ranges, the default font", inFile(bold, "I"), drawn(listOf("Brand"), "I"))
            assertEquals("$ranges, in the range", inFile(sans, "H"), drawn(listOf("Brand"), "H"))
            assertEquals("$ranges, both", 2, BakeFontRegistry.resolve(listOf("Brand"), 400, false, FONT_SYNTHESIS_ALL, "HI")!!.runs!!.size)
        }
    }

    /** A field is drawn with spans, so it needs no font behind another one. */
    @Test
    fun aFieldTakesTheSameFonts() {
        register("Arabic", arabic)
        BakeTypefaceCache.setDefaultFamily(register("Hebrew", hebrew))
        declareBrand()
        fun font(text: String): Typeface {
            val fonts = BakeFieldFonts().apply { style(400, false); families("Brand", FONT_SYNTHESIS_ALL) }
            val value = SpannableStringBuilder(text).also { fonts.draw(it, 0, it.length) }
            return value.getSpans(0, value.length, BakeFieldFontSpan::class.java).singleOrNull()?.typeface ?: fonts.typeface
        }
        assertEquals("the default font", inFile(hebrew, HEBREW), inTypeface(font(HEBREW), HEBREW))
        assertEquals("an unnamed one", inFile(sans, ARABIC), inTypeface(font(ARABIC), ARABIC))
    }

    /** One named font that has all of the text: no part is made, whatever the default font is. */
    @Test
    fun aTextInItsNamedFontIsNotSplit() {
        declareBrand()
        for (default in listOf(null, register("Hebrew", hebrew))) {
            BakeTypefaceCache.setDefaultFamily(default)
            assertNull("$default", BakeFontRegistry.resolve(listOf("Brand"), 400, false, FONT_SYNTHESIS_ALL, "HI")!!.runs)
        }
    }
}
