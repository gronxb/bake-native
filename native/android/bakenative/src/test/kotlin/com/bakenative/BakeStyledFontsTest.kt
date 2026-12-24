package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.os.LocaleList
import com.bakenative.newer.Fonts29
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Locale

/** The fonts of [BakeStyledFonts] look as `Typeface.create(base, weight, italic)` draws them, and do not add up. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34, 35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeStyledFontsTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = TemporaryFolder()
    private val sans = parityFontFile("Sans")
    private val variable = repositoryFile("packages/core/fonts/Geist-Variable.ttf")
    private val language = LocaleList.getDefault()

    @Before
    @After
    fun noFonts() {
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        LocaleList.setDefault(language)
    }

    private data class Look(val pixels: List<Int>, val width: Float)

    private fun look(font: Typeface, text: String): Look {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
        paint.textSize = 40f
        paint.typeface = font
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).drawText(text, 5f, 50f, paint)
        val pixels = IntArray(WIDTH * HEIGHT).also { bitmap.getPixels(it, 0, WIDTH, 0, 0, WIDTH, HEIGHT) }
        assertTrue("SETUP: $text drew nothing", pixels.any { it != 0 })
        return Look(pixels.toList(), paint.measureText(text))
    }

    private fun assertSameLook(message: String, expected: Look, actual: Look) {
        val pixels = expected.pixels.indices.count { expected.pixels[it] != actual.pixels[it] }
        assertTrue("$message: $pixels pixels differ, width ${expected.width} and ${actual.width}", expected == actual)
    }

    /** Held for the whole run, as `Typeface.create` is only right for a base that lives on. */
    private fun base(rule: BakeFontFaceRule, weight: Int = 400): Typeface {
        val variation = if (rule.isVariable) "'wght' $weight" else null
        val font = if (Build.VERSION.SDK_INT >= 29) Fonts29.typeface(rule, weight, variation, emptyList(), 400, false)
        else Typeface.Builder(rule.file!!).apply { if (variation != null) setFontVariationSettings(variation) }.build()
        return font.also { held += it }
    }

    private fun bundle(rule: BakeFontFaceRule, weight: Int, italic: Boolean): Typeface {
        BakeFontRegistry.replaceManifestFontFaces(listOf(rule))
        return BakeFontRegistry.resolve(listOf(rule.family), weight, italic, FONT_SYNTHESIS_ALL, "Ag")!!.primaryTypeface
    }

    /** Korean and Han are not in the file: the system's fonts draw them. */
    @Test
    fun aRegularFileLooksAsBefore() {
        val rule = regularRule("Regular", sans)
        val base = base(rule)
        assertTrue("SETUP: the file has Korean", !BakeFontCoverages.of(sans).has('한'.code))
        for (text in listOf("Hamburg", "한글 HI", "直骨", "אב")) for ((weight, italic) in listOf(700 to false, 400 to true, 700 to true)) {
            val before = look(Typeface.create(base, weight, italic), text)
            assertSameLook("$text $weight $italic", before, look(bundle(rule, weight, italic), text))
            assertNotEquals("SETUP: $text looks the same in every style", look(base, text), before)
        }
    }

    @Test
    fun theDefaultFontLooksAsBefore() {
        val base = (if (Build.VERSION.SDK_INT >= 29) Fonts29.typeface(BakeFontBytes.of(sans)) else Typeface.createFromFile(sans)).also { held += it }
        // Gone after the test: a registered file is a fallback for every other font.
        BakeTypefaceCache.registerFont("Default", sans.copyTo(File(folder.root, "d.ttf")))
        BakeTypefaceCache.setDefaultFamily("Default")
        for (weight in listOf(400, 500, 700)) for (italic in listOf(false, true)) for (text in listOf("Hamburg", "한글 HI")) {
            assertSameLook("$text $weight $italic", look(Typeface.create(base, weight, italic), text), look(BakeTypefaceCache.get(weight, italic), text))
        }
    }

    /** The system's language chooses the Han shapes, also in a font that the file's font falls back to. */
    @Test
    fun theLanguageStillChoosesTheHanShapes() {
        val rule = regularRule("Regular", sans)
        val base = base(rule)
        val shapes = listOf("ja", "zh-CN", "zh-TW", "ko").map { tag ->
            LocaleList.setDefault(LocaleList(Locale.forLanguageTag(tag)))
            val before = look(Typeface.create(base, 700, false), "直骨")
            assertSameLook(tag, before, look(bundle(rule, 700, false), "直骨"))
            before
        }
        assertTrue("SETUP: every language has the same shapes", shapes.distinct().size > 1)
    }

    @Test
    fun aVariableFontKeepsItsWeightWhenItIsSlanted() {
        val rule = regularRule("Variable", variable).copy(weightMin = 100, weightMax = 900, isVariable = true)
        val looks = listOf(200, 400, 800).map { weight ->
            val before = look(Typeface.create(base(rule, weight), weight, true), "Hamburg")
            assertSameLook("$weight", before, look(bundle(rule, weight, true), "Hamburg"))
            before
        }
        assertEquals("SETUP: different looks", 3, looks.distinct().size)
    }

    /** What stays for the life of the process. */
    @Test
    fun openingABundleAgainKeepsNoMoreFonts() {
        val slanted = regularRule("Variable", variable.copyTo(File(folder.root, "v.ttf"))).copy(weightMin = 100, weightMax = 900, isVariable = true)
        val regular = regularRule("Regular", sans.copyTo(File(folder.root, "r.ttf")))
        fun open() {
            BakeFontRegistry.replaceManifestFontFaces(emptyList())
            BakeTypefaceCache.registerFont("Regular", regular.file!!, byApp = false)
            BakeTypefaceCache.setDefaultFamily("Regular")
            BakeTypefaceCache.get(700)
            BakeTypefaceCache.get(400)
            BakeTypefaceCache.setDefaultFamily(null)
            for (weight in listOf(200, 800)) bundle(slanted, weight, true)
            for (italic in listOf(false, true)) bundle(regular, 700, italic)
        }
        val before = BakeStyledFonts.kept
        open()
        // Android 9: one for the regular file, and one for each weight of the slanted variable font.
        assertEquals(if (Build.VERSION.SDK_INT >= 29) 0 else 3, BakeStyledFonts.kept - before)
        val opened = BakeStyledFonts.kept
        repeat(100) { open() }
        assertEquals("fonts after 100 more openings", opened, BakeStyledFonts.kept)
    }

    private companion object {
        const val WIDTH = 300
        const val HEIGHT = 70
        val held = ArrayList<Typeface>()
    }
}
