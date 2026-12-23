package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.lang.reflect.Modifier

/** On a device the core itself answers, through JNI. The JVM tests of the default font have its answers from a file. */
class DefaultFontWeightDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val assets = instrumentation.context.assets
    private val record = JSONObject(assets.open("font-weights.json").bufferedReader().use { it.readText() })
    private val names = mapOf(400 to "Regular", 500 to "Medium", 700 to "Bold")

    private fun JSONArray.ints() = List(length()) { getInt(it) }

    private fun file(weight: Int): File {
        val name = "BakeParitySans-${names.getValue(weight)}.ttf"
        val file = File(instrumentation.targetContext.cacheDir, name)
        assets.open(name).use { from -> file.outputStream().use { from.copyTo(it) } }
        return file
    }

    private fun width(typeface: Typeface) =
        Paint().apply { textSize = 40f; this.typeface = typeface }.measureText("Hamburgefonstiv 0123")

    /** The function of the library itself, past [BakeFontMatch.matcher]. */
    private val nativeMatch = BakeFontMatch::class.java
        .getDeclaredMethod("nativeMatch", IntArray::class.java, Int::class.java, Boolean::class.java)
        .apply { isAccessible = true }
    private val product = BakeFontMatch.matcher
    private var questions = 0

    /** Lets the product answer, and holds each answer to the library's. */
    @Before
    fun compareWithTheLibrary() {
        assertTrue("nativeMatch is in the library", Modifier.isNative(nativeMatch.modifiers))
        BakeFontMatch.matcher = BakeFontMatch.Matcher { faces, weight, italic ->
            questions++
            product.match(faces, weight, italic).also {
                assertEquals("the library at $weight", nativeMatch.invoke(null, faces, weight, italic), it)
            }
        }
    }

    @After
    fun reset() {
        BakeFontMatch.matcher = product
        BakeTypefaceCache.setDefaultFamily(null)
    }

    @Test
    fun defaultFamilyTakesTheFaceTheCssRulePicks() {
        val asked = record.getJSONArray("asked").ints()
        val families = record.getJSONArray("families")
        for (i in 0 until families.length()) {
            val faces = families.getJSONObject(i).getJSONArray("faces").ints()
            val files = faces.associateWith(::file)
            for ((order, weights) in mapOf("in order" to faces, "reversed" to faces.reversed())) {
                val name = "Device $faces $order"
                for (weight in weights) BakeTypefaceCache.registerFont(name, files.getValue(weight))
                BakeTypefaceCache.setDefaultFamily(name)
                questions = 0
                val byWidth = faces.associateBy { width(Typeface.createFromFile(files.getValue(it))) }
                assertEquals("SETUP: the files are told apart by their width", faces.size, byWidth.size)
                val drawn = asked.map { byWidth[width(BakeTypefaceCache.get(it))] }
                assertEquals(name, families.getJSONObject(i).getJSONArray("drawn").ints(), drawn)
                assertEquals("the library was asked for each weight", asked.size, questions)
            }
        }
    }
}
