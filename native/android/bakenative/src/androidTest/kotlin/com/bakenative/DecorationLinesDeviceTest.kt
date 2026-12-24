package com.bakenative

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Test

/** On a device the core itself says where the lines go, through JNI. The JVM tests answer with the same file. */
class DecorationLinesDeviceTest {
    @Test
    fun theLibraryGivesTheRowsChromiumDrew() {
        val rows = InstrumentationRegistry.getInstrumentation().context.assets.open("text-lines.tsv").bufferedReader()
            .readLines().filterNot { it.startsWith("#") }.drop(1).map { it.split('\t') }
        assertEquals("SETUP: rows in the file", 272, rows.size)
        val wrong = rows.filter { row ->
            val (line, offset, scale, size, ascent) = row
            val s = scale.toFloat()
            // A baseline above the view: the numbers of a line there are negative.
            listOf(100, -100).any { baseline ->
                val lines = BakeDecorationLines.rule.lines(
                    baseline.toFloat(), size.toFloat() * s, ascent.toFloat(), offset.toFloatOrNull() ?: Float.NaN, s,
                )
                val top = if (line == "underline") BakeDecorationLines.underlineTop(lines) else BakeDecorationLines.lineThroughTop(lines)
                top.toInt() - baseline != row[5].toInt() ||
                    BakeDecorationLines.thickness(lines).toInt() != row[6].toInt()
            }
        }
        assertEquals("rows that differ from Chromium's", emptyList<List<String>>(), wrong)
    }
}
