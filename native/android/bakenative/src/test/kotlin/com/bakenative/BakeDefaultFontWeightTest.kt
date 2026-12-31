package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.ceil

/** The app's default font draws every weight with the file that Chromium draws it with. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeDefaultFontWeightTest {
    @get:Rule val core = CoreFontAnswers()

    private val repository = generateSequence(File("").absoluteFile) { it.parentFile }
        .first { File(it, "packages/core/fonts").isDirectory }
    private val record =
        JSONObject(File(repository, "native/rust/crates/bake-text/corpus/font-weights.json").readText())
    private val asked = record.getJSONArray("asked").ints()
    private val families = record.getJSONArray("families").let { all ->
        (0 until all.length()).associate { i ->
            all.getJSONObject(i).let { it.getJSONArray("faces").ints() to it.getJSONArray("drawn").ints() }
        }
    }
    private val cuts = mapOf(400 to "Regular", 500 to "Medium", 700 to "Bold")
        .mapValues { File(repository, "tests/e2e/parity5/fonts/BakeParitySans-${it.value}.ttf") }

    private fun JSONArray.ints() = List(length()) { getInt(it) }

    private fun width(typeface: Typeface?) =
        Paint().apply { textSize = 40f; this.typeface = typeface }.measureText("Hamburgefonstiv 0123")

    @After
    fun noDefaultFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun drawn(family: String, files: List<Int>): List<Int?> {
        for (weight in files) BakeTypefaceCache.registerFont(family, cuts.getValue(weight))
        BakeTypefaceCache.setDefaultFamily(family)
        val byWidth = files.associateBy { width(Typeface.createFromFile(cuts.getValue(it))) }
        assertEquals("SETUP: the files are told apart by their width", files.size, byWidth.size)
        return asked.map { byWidth[width(BakeTypefaceCache.get(it))] }
    }

    @Test
    fun defaultFamilyTakesTheFaceTheCssRulePicks() {
        for ((faces, expected) in families) assertEquals("$faces", expected, drawn("Weights $faces", faces))
    }

    /** A family that the app registers and names, but that is not the default one (#1009). */
    @Test
    fun aRegisteredFamilyTakesTheSameFace() {
        for ((faces, expected) in families) {
            val family = "Named $faces"
            for (weight in faces) BakeTypefaceCache.registerFont(family, cuts.getValue(weight))
            val byWidth = faces.associateBy { width(Typeface.createFromFile(cuts.getValue(it))) }
            val drawn = asked.map { weight ->
                byWidth[width(BakeFontRegistry.resolve(listOf(family), weight, false, FONT_SYNTHESIS_ALL, "Wi")?.primaryTypeface)]
            }
            assertEquals("$faces", expected, drawn)
        }
    }

    @Test
    fun theCoreIsAskedOncePerWeightAndNeverWhileMeasuring() {
        drawn("Asked once", listOf(400, 700))
        assertEquals("one question for each weight", asked.size, core.questions)
        val host = createPointerTestHost(Robolectric.buildActivity(Activity::class.java).setup().get())
        for (text in listOf("first", "second", "third")) for (weight in asked) {
            host.measureText(text, 16f, weight, 0, -1f)
            BakeTypefaceCache.get(weight)
        }
        assertEquals("a later text asks nothing", asked.size, core.questions)
    }

    @Test
    fun anAppFontAsksTheCoreOncePerWeight() {
        val rules = listOf(400, 700).map {
            BakeFontFaceRule(
                family = "Asked Once", familyLower = "asked once", weightMin = it, weightMax = it, italic = false,
                unicodeRanges = emptyList(), file = cuts.getValue(it), assetPath = null, assets = null, isVariable = false,
            )
        }
        BakeFontRegistry.replaceManifestFontFaces(rules)
        val byWidth = listOf(400, 700).associateBy { width(Typeface.createFromFile(cuts.getValue(it))) }
        try {
            for (text in listOf("first", "second", "third")) {
                val drawn = asked.map { weight ->
                    val font = BakeFontRegistry.resolve(listOf("Asked Once"), weight, false, FONT_SYNTHESIS_ALL, text)
                    byWidth[width(font?.primaryTypeface)]
                }
                assertEquals(text, families[listOf(400, 700)], drawn)
                assertEquals("questions after the $text text", asked.size, core.questions)
            }
        } finally {
            BakeFontRegistry.replaceManifestFontFaces(emptyList())
        }
    }

    /** A regular file alone is emboldened for bold text. Its lines must stay as the core laid them out. */
    @Test
    fun anEmboldenedLineThatJustFitsStaysWholeAndOnOneLine() {
        BakeTypefaceCache.registerFont("Regular only", cuts.getValue(400))
        BakeTypefaceCache.setDefaultFamily("Regular only")
        val host = createPointerTestHost(Robolectric.buildActivity(Activity::class.java).setup().get())
        val text = "Hamburgefonstiv 0123"
        val inks = listOf(400, 700).associateWith { weight ->
            val measured = Float.fromBits((host.measureText(text, 16f, weight, 0, -1f) ushr 32).toInt()) * host.density
            val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
            view.applyText(text, Color.BLACK, 16f * host.density, weight, 0, 0)
            val width = ceil(measured).toInt()
            view.layout(0, 0, width, 200)
            assertEquals("lines at $weight", 1, view.ensureLayout(width.toFloat()).lineCount)
            val canvas = DrawnLineCanvas(Bitmap.createBitmap(width, 200, Bitmap.Config.ARGB_8888), text)
            view.drawBakeText(canvas)
            val drawn = canvas.lines.single().run { right - left }
            assertEquals("drawn as measured at $weight", measured, drawn, 1f / 64 + 0.001f)
            fun ink(columns: Int): Int {
                val pixels = Bitmap.createBitmap(columns, 200, Bitmap.Config.ARGB_8888)
                view.drawBakeText(Canvas(pixels))
                return IntArray(columns * 200).also { pixels.getPixels(it, 0, columns, 0, 0, columns, 200) }.sumOf { it ushr 24 }
            }
            assertEquals("nothing is cut off at $weight", ink(width + 40), ink(width))
            ink(width)
        }
        assertTrue("SETUP: bold is darker, $inks", inks.getValue(700) > inks.getValue(400) * 1.05)
    }

    /** `fonts/` is read by name, so the bold file comes first. */
    @Test
    fun theOrderOfTheFilesDoesNotMatter() {
        for ((faces, expected) in families) {
            assertEquals("$faces", expected, drawn("Reversed $faces", faces.reversed()))
        }
    }
}
