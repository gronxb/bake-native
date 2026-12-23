package com.bakenative

import android.app.Activity
import android.graphics.Paint
import android.graphics.Typeface
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The app's default font draws every weight with the file that Chromium draws it with. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeDefaultFontWeightTest {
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
    private val native = BakeFontMatch.matcher

    private var questions = 0

    private fun JSONArray.ints() = List(length()) { getInt(it) }

    private fun width(typeface: Typeface?) =
        Paint().apply { textSize = 40f; this.typeface = typeface }.measureText("Hamburgefonstiv 0123")

    /** No native library here, so the core's answers come from the record it is tested against. */
    @Before
    fun answersOfTheCore() {
        BakeFontMatch.matcher = BakeFontMatch.Matcher { faces, weight, _ ->
            questions++
            val weights = faces.toList().chunked(3) { it[0] }
            weights.indexOf(families.getValue(weights.sorted())[asked.indexOf(weight)])
        }
    }

    @After
    fun reset() {
        BakeFontMatch.matcher = native
        BakeTypefaceCache.setDefaultFamily(null)
    }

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

    @Test
    fun theCoreIsAskedOncePerWeightAndNeverWhileMeasuring() {
        drawn("Asked once", listOf(400, 700))
        assertEquals("one question for each weight", asked.size, questions)
        val host = createPointerTestHost(Robolectric.buildActivity(Activity::class.java).setup().get())
        for (text in listOf("first", "second", "third")) for (weight in asked) {
            host.measureText(text, 16f, weight, 0, -1f)
            BakeTypefaceCache.get(weight)
        }
        assertEquals("a later text asks nothing", asked.size, questions)
    }

    /** `fonts/` is read by name, so the bold file comes first. */
    @Test
    fun theOrderOfTheFilesDoesNotMatter() {
        for ((faces, expected) in families) {
            assertEquals("$faces", expected, drawn("Reversed $faces", faces.reversed()))
        }
    }
}
