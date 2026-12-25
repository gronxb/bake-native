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

    /**
     * What is left of the first fill's cost when a screen was measured before it, as in an app. Each of the next two
     * tests has to run in a process of its own: only the first calls of a process count.
     */
    @Test
    fun coldMeasuresThenFill() = cold("measures first", measuresFirst = true)

    @Test
    fun coldFillThenMeasures() = cold("fill first", measuresFirst = false)

    private fun cold(name: String, measuresFirst: Boolean) {
        val startSet = allPairs(start)
        val won = added('원', start)
        val lines = ArrayList<String>()
        var sum = 0f
        instrumentation.runOnMainSync {
            val measurer = BakeTextMeasurer(density, instrumentation.targetContext)
            fun timed(what: String, ask: () -> Float) {
                val from = System.nanoTime()
                val answer = ask()
                lines += "$what %.1f us".format((System.nanoTime() - from) / 1000.0)
                sum += answer
            }
            fun measure(text: String) =
                measurer.measure(text, 16f, 600, 1, Float.POSITIVE_INFINITY).toFloat()
            fun advances(text: String) = measurer.runAdvances("", text, 16f, 600, false, false, 0)[0]
            fun fills(which: String) {
                timed("$which start set") { advances(startSet) }
                timed("$which syllable") { advances(won) }
            }
            // The timer itself is warm before the first line that counts.
            repeat(100) { timed("") { 0f } }
            lines.clear()
            if (!measuresFirst) fills("first")
            // The prices of a first screen, in dollars and in won.
            timed("first price") { measure("\$1,000.56") }
            timed("11 more prices") { (1..11).map { measure("\$${1000 + it}.56") }.sum() }
            timed("first price in won") { measure("1,000원") }
            timed("11 more in won") { (1..11).map { measure("${1000 + it}원") }.sum() }
            if (measuresFirst) fills("first")
            fills("second")
        }
        assertTrue("SETUP: the host gave widths", sum != 0f)
        val report = "${Build.MODEL}, API ${Build.VERSION.SDK_INT}, $name: ${lines.joinToString(", ")}"
        instrumentation.sendStatus(2, Bundle().apply { putString("stream", "\nADVANCE COLD on $report\n") })
        Log.i("AdvanceCost", "COLD $report")
    }

    /** The 24 rows that the benchmark CoinList mounts first: name, ticker, price, change. */
    private val coins = """
        Belalilon BEELP $1,443.31 +4.88%
        Zeniris ZBIBF $450.83 -3.78%
        Hypasys HNWYU $389.04 -7.69%
        Venaliis VFQ $11.35 -1.36%
        Venenvra VAU $0.0009697 -0.52%
        Novonaex NSPWC $11.52 -15.91%
        Staenora SHWSK $0.05345 -8.08%
        Rhoonanex RKL $1,180.67 -8.83%
        Rhoenmint RZTNI $25.28 -13.39%
        Solalon SPY $4.79 -0.83%
        Yorortis YEG $28.24 +13.85%
        Venardex VDC $0.0002033 -7.98%
        Kaienris KJZGC $0.009605 +15.02%
        Solumdex SMUP $0.2092 +9.46%
        Jovex JRWEX $85.88 +4.12%
        Galcoin GIIU $480.69 +9.67%
        Merixris MXIRH $0.0003736 +1.32%
        Novetum NBMZZ $140.40 +10.36%
        Jovnex JUZU $5.01 +11.58%
        Rhoonatum RHH $2.11 +0.29%
        Novsys NFBQW $2,699.47 +4.26%
        Eononaano EINX $130.31 -2.09%
        Hypora HEV $4.26 -4.56%
        Jovodex JYN $3.40 -13.25%
    """.trimIndent().lines().map { it.split(' ') }

    /** What the first screen pays today: the texts are laid out and drawn, none is measured. */
    @Test
    fun coldDrawOnly() = firstScreen("draw only", measured = 0)

    /** The core asks for "W" of each font and for every name, price and change first. */
    @Test
    fun coldMeasureAllThenDraw() = firstScreen("measure all, then draw", measured = 24)

    /** The same, but only for the rows that are seen. */
    @Test
    fun coldMeasureSeenThenDraw() = firstScreen("measure the seen rows, then draw", measured = 12)

    /** The core asks once for each font: "W" and the names, prices and changes of all 24 rows in one string. */
    @Test
    fun coldAskOnceThenDraw() = firstScreen("one question for each font, then draw", measured = 24, atOnce = true)

    /** The same, but only for the rows that are seen. */
    @Test
    fun coldAskOnceSeenThenDraw() =
        firstScreen("one question for each font, the seen rows, then draw", measured = 12, atOnce = true)

    /**
     * Each test has to run in a process of its own. The difference of the totals is what the measures add to the first
     * screen: a word that was measured is drawn faster, and what is loaded once is paid once.
     */
    private fun firstScreen(name: String, measured: Int, atOnce: Boolean = false) {
        val context = instrumentation.targetContext
        val white = android.graphics.Color.WHITE
        val lines = ArrayList<String>()
        var sum = 0f
        instrumentation.runOnMainSync {
            val measurer = BakeTextMeasurer(density, context)
            val canvas = android.graphics.Canvas(
                android.graphics.Bitmap.createBitmap(400, 200, android.graphics.Bitmap.Config.ARGB_8888),
            )
            fun measure(text: String, size: Float, weight: Int) =
                measurer.measure(text, size, weight, 1, Float.POSITIVE_INFINITY).toFloat()
            fun draw(text: String, size: Float, weight: Int, width: Int, height: Int) {
                val view = BakeText(context)
                view.applyText(text, white, size * density, weight, 0, 0)
                val (w, h) = (width * density).toInt() to (height * density).toInt()
                view.measure(
                    android.view.View.MeasureSpec.makeMeasureSpec(w, android.view.View.MeasureSpec.EXACTLY),
                    android.view.View.MeasureSpec.makeMeasureSpec(h, android.view.View.MeasureSpec.EXACTLY),
                )
                view.layout(0, 0, w, h)
                view.draw(canvas)
            }
            fun timed(what: String, block: () -> Unit): Double {
                val from = System.nanoTime()
                block()
                val us = (System.nanoTime() - from) / 1000.0
                lines += "$what %.1f us".format(us)
                return us
            }
            repeat(100) { timed("") {} }
            lines.clear()
            val asked = timed("measures") {
                val seen = coins.take(measured)
                if (atOnce) {
                    fun ask(text: String, size: Float, weight: Int) {
                        sum += measurer.runAdvances("", text, size, weight, false, false, 0)[0]
                    }
                    ask("W", 15f, 600)
                    ask("W", 13f, 400)
                    ask(seen.joinToString(" ", "W ") { "${it[0]} ${it[2]}" }, 16f, 600)
                    ask(seen.joinToString(" ", "W ") { it[3] }, 12f, 600)
                    return@timed
                }
                val fonts = listOf(15f to 600, 16f to 600, 13f to 400, 12f to 600)
                if (measured > 0) for ((size, weight) in fonts) sum += measure("W", size, weight)
                for ((coin, _, price, change) in seen) {
                    sum += measure(coin, 16f, 600) + measure(price, 16f, 600) + measure(change, 12f, 600)
                }
            }
            val drawn = timed("draws") {
                for ((coin, ticker, price, change) in coins.take(12)) {
                    draw(ticker.take(1), 15f, 600, 32, 20)
                    draw(coin, 16f, 600, 111, 20)
                    draw(ticker, 13f, 400, 111, 16)
                    draw(price, 16f, 600, 104, 20)
                    draw(change, 12f, 600, 68, 18)
                }
            }
            lines += "total %.1f us".format(asked + drawn)
        }
        assertEquals("SETUP: 24 rows of four texts", listOf(24, 96), listOf(coins.size, coins.sumOf { it.size }))
        assertTrue("SETUP: the host gave widths", measured == 0 || sum > 0f)
        val report = "${Build.MODEL}, API ${Build.VERSION.SDK_INT}, $name: ${lines.joinToString(", ")}"
        instrumentation.sendStatus(2, Bundle().apply { putString("stream", "\nADVANCE COLD on $report\n") })
        Log.i("AdvanceCost", "COLD $report")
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
