package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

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

    @After
    fun noDefaultFont() = BakeTypefaceCache.setDefaultFamily(null)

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
                val byWidth = faces.associateBy { width(Typeface.createFromFile(files.getValue(it))) }
                assertEquals("SETUP: the files are told apart by their width", faces.size, byWidth.size)
                val drawn = asked.map { byWidth[width(BakeTypefaceCache.get(it))] }
                assertEquals(name, families.getJSONObject(i).getJSONArray("drawn").ints(), drawn)
            }
        }
    }
}
