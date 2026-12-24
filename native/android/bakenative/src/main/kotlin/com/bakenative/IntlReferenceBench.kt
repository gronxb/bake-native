package com.bakenative

import android.os.Debug
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Scratch, not for `main`: times one [IntlReference.Way] with the loops of `IntlBench`. It prints no time if one value is wrong. */
object IntlReferenceBench {
    /** The numbers of a case, i = 0 to 99. Every number of "compact ties" is exactly between two answers. */
    private fun number(case: String, i: Int): Double = if (case == "compact ties") 105000.0 + i * 20000 else 12345.0 + i * 98765

    /** The last number asks for the text only. */
    private fun request(options: String, x: Double): ByteArray {
        val s = listOf("ko-KR", options).map { it.toByteArray() }
        val b = ByteBuffer.allocate(s.sumOf { it.size + 4 } + 16).order(ByteOrder.LITTLE_ENDIAN)
        for (t in s) b.putInt(t.size).put(t)
        return b.putDouble(x).putDouble(1.0).array()
    }

    private fun options(case: String) = when (case) {
        "unit" -> "measure-unit/length-kilometer unit-width-short .### rounding-mode-half-up"
        "compact ties" -> "compact-short rounding-mode-half-up"
        else -> "currency/KRW compact-short rounding-mode-half-up"
    }

    /** An answer is one pair: `literal` and the text. Any other answer is shown with its types, so it is wrong. */
    private fun text(answer: ByteArray?): String {
        val b = ByteBuffer.wrap(answer ?: return "no answer").order(ByteOrder.LITTLE_ENDIAN)
        fun next() = String(ByteArray(b.int).also { b.get(it) }, Charsets.UTF_8)
        val parts = ArrayList<Pair<String, String>>()
        while (b.hasRemaining()) parts += next() to next()
        val only = parts.singleOrNull()
        return if (only?.first == "literal") only.second else "not one text: $parts"
    }

    /** The values that [format] does not answer right. */
    internal fun wrong(case: String, format: (ByteArray) -> ByteArray?): List<String> {
        // `integer:12|group:,|…`, of which only the values count here.
        val right = IntlReferenceAnswers.RIGHT.getValue(case).lines()
            .map { line -> line.split('|').joinToString("") { it.substringAfter(':') } }
        check(right.size == 100)
        return right.mapIndexedNotNull { i, expected ->
            val x = number(case, i)
            val got = text(format(request(options(case), x)))
            if (got == expected) null else "$x: $got, not $expected"
        }
    }

    private fun bytes() = Debug.getRuntimeStat("art.gc.bytes-allocated").toLong()

    /** Each way runs in a process of its own: [row] is its place in [IntlReference.Way]. */
    fun run(row: Int) = Thread { measure(IntlReference.Way.entries[row]) }.start()

    private fun measure(way: IntlReference.Way) {
        val name = "${way.case}, ${way.name}"
        val requests = List(100) { request(options(way.case), number(way.case, it)) }
        repeat(3000) { IntlReference.numberFormat(way, requests[it % 100]) }
        val times = ArrayList<Long>()
        var allocated = 0L
        repeat(15) {
            val b = bytes()
            val t = System.nanoTime()
            repeat(1000) { i -> IntlReference.numberFormat(way, requests[i % 100]) }
            times += (System.nanoTime() - t) / 1000
            allocated = (bytes() - b) / 1000
        }
        @Suppress("DEPRECATION") Debug.startAllocCounting()
        @Suppress("DEPRECATION") val counted = Debug.getThreadAllocCount()
        repeat(1000) { i -> IntlReference.numberFormat(way, requests[i % 100]) }
        @Suppress("DEPRECATION") val objects = (Debug.getThreadAllocCount() - counted) / 1000
        @Suppress("DEPRECATION") Debug.stopAllocCounting()
        var firstBytes = 0L
        val made = List(220) {
            IntlReference.clear()
            if (it == 20) firstBytes = bytes()
            val t = System.nanoTime()
            IntlReference.numberFormat(way, requests[0])
            System.nanoTime() - t
        }.drop(20).sorted()
        firstBytes = (bytes() - firstBytes) / 200
        // How much of a first use is the reading of the option text.
        val reading = List(220) {
            val t = System.nanoTime()
            IntlReference.Options(options(way.case))
            System.nanoTime() - t
        }.drop(20).sorted()[100]
        // The checks come after the timed calls, so that they do not warm anything up before them.
        IntlReference.clear()
        val wrong = wrong(way.case) { IntlReference.numberFormat(way, it) }
        if (wrong.isNotEmpty()) return println("INTLREF $name: NO TIME, ${wrong.size} of 100 wrong, ${wrong[0]}\nINTLREF END")
        // The check must be able to fail: number 50 gets the text of number 51, and only that one may be reported.
        val planted = wrong(way.case) { IntlReference.numberFormat(way, if (it.contentEquals(requests[50])) requests[51] else it) }
        if (planted.size != 1 || !planted[0].startsWith("${number(way.case, 50)}: ")) {
            return println("INTLREF $name: NO TIME, the check did not report the planted wrong text: $planted\nINTLREF END")
        }
        println("INTLREF $name: planted wrong text reported, ${planted[0]}")
        println("INTLREF $name: 100 of 100 right; format ${times.sorted()[7]} ns, $allocated bytes; first use of a formatter ${made[100]} ns, $firstBytes bytes, $reading ns of it for the option text; $objects objects")
        println("INTLREF END")
    }
}
