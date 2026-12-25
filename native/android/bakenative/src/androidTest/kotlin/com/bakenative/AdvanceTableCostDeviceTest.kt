package com.bakenative

import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A measurement, not a test for `main`: what this host needs to give the core the advances of a string that holds all
 * pairs of some characters, and what one measure of a short text costs. Without the JNI call around them.
 * `AdvanceTableCostTests.swift` has the same rows.
 */
class AdvanceTableCostDeviceTest {
    private class Row(val name: String, val newFont: Boolean, val run: (round: Int, size: Float) -> Float)

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val density = instrumentation.targetContext.resources.displayMetrics.density

    private val start = "0123456789\$,.%+-"

    /** Each pair of [chars] in both orders, and each character twice in a row. */
    private fun allPairs(chars: String) = buildString {
        for (i in chars.indices) {
            append(chars[i])
            for (j in i + 1 until chars.length) append(chars[i]).append(chars[j])
        }
        append(chars[0])
    }

    /** The pairs of [new] with itself and with each of [known], in both orders. */
    private fun added(new: Char, known: String) = buildString {
        append(new).append(new)
        for (c in known) append(c).append(new)
    }

    /** Two words that no other round has: Android keeps the shape of each word it has seen. */
    private fun name(round: Int): String {
        val parts = listOf("ba", "co", "di", "fu", "ge", "ha", "ki", "lo", "mu", "ne")
        val word = parts[round / 100 % 10] + parts[round / 10 % 10] + parts[round % 10]
        return "B${word}n C${word}h"
    }

    private fun pairs(text: String) = text.zipWithNext().toSet()

    @Test
    fun theStringsHoldAllPairs() {
        assertEquals(257, allPairs(start).length)
        assertEquals(256, pairs(allPairs(start)).size)
        val won = added('원', start)
        assertEquals(34, won.length)
        for (c in start) assertTrue("$c", ('원' to c) in pairs(won) && (c to '원') in pairs(won))
        assertTrue(('원' to '원') in pairs(won))
        assertEquals(400, (0 until 400).map(::name).toSet().size)
    }

    @Test
    fun theCostOfAFill() {
        val startSet = allPairs(start)
        val won = added('원', start)
        // The table at its limit of 64 characters: the last one is paired with the 63 before it.
        val last = added('힣', start + CharArray(47) { '가' + 28 * it }.concatToString())
        assertEquals(128, last.length)
        val rounds = 400
        val warm = 200
        val times = ArrayList<List<Double>>()
        val rows = ArrayList<Row>()
        var sum = 0f
        instrumentation.runOnMainSync {
            val measurer = BakeTextMeasurer(density, instrumentation.targetContext)
            fun advances(text: String, size: Float) = measurer.runAdvances("", text, size, 600, false, false, 0)[0]
            fun measure(text: String, size: Float) =
                measurer.measure(text, size, 600, 1, Float.POSITIVE_INFINITY).toFloat()
            rows += Row("advances, start set, 257 characters", true) { _, size -> advances(startSet, size) }
            rows += Row("advances, one syllable after it, 34", true) { _, size -> advances(won, size) }
            rows += Row("advances, the last of 64 characters, 128", true) { _, size -> advances(last, size) }
            rows += Row("measure, first price of a font", true) { round, size -> measure("\$${1000 + round}.56", size) }
            rows += Row("measure, a new price", false) { round, size -> measure("\$${1000 + round}.56", size) }
            rows += Row("measure, a new price in won", false) { round, size -> measure("${1000 + round}원", size) }
            rows += Row("measure, a new name", false) { round, size -> measure(name(round), size) }
            var newSize = 12f
            val all = rows.map { DoubleArray(rounds) }
            repeat(rounds) { round ->
                for ((i, row) in rows.withIndex()) {
                    // A new size is a new font: nothing shaped before can be used again.
                    if (row.newFont) newSize += 0.015625f
                    val size = if (row.newFont) newSize else 11f
                    val from = System.nanoTime()
                    val answer = row.run(round, size)
                    all[i][round] = (System.nanoTime() - from) / 1000.0
                    sum += answer
                }
            }
            all.mapTo(times) { it.toList() }
        }
        assertTrue("SETUP: the host gave widths", sum != 0f)
        val lines = rows.mapIndexed { i, row ->
            val sorted = times[i].drop(warm).sorted()
            "%s: first %.1f us, median %.1f us, p95 %.1f us".format(
                row.name, times[i][0], sorted[sorted.size / 2], sorted[sorted.size * 95 / 100],
            )
        }
        val report = "${Build.MODEL}, API ${Build.VERSION.SDK_INT}, density $density\n${lines.joinToString("\n")}"
        instrumentation.sendStatus(2, Bundle().apply { putString("stream", "\nADVANCE COST on $report\n") })
        Log.i("AdvanceCost", report)
    }
}
