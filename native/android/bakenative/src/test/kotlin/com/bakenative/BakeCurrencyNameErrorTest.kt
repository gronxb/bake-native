package com.bakenative

import android.icu.text.NumberFormat
import android.icu.util.Currency
import android.icu.util.ULocale
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Android's NumberFormatter throws for the name of a currency in some locales (ICU-22619). The first number that meets the error replaces it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 30, 33, 34, 35])
class BakeCurrencyNameErrorTest {
    private val api = RuntimeEnvironment.getApiLevel()
    private val formats = BakeNativeIntl.numberFormats

    private fun name(currency: String) = "currency/$currency unit-width-full-name .00 rounding-mode-half-up"

    private fun text(locale: String, skeleton: String, x: Double) =
        numberParts(locale, skeleton, x.toRawBits())?.joinToString("") { it.second }

    private fun kept(locale: String, skeleton: String) = formats["$locale\u0000$skeleton"]

    @Before
    fun nothingKept() = formats.clear()

    /** Each number is the first of its formatter once, and then a later one. */
    @Test
    fun everyKindOfNumberHasItsText() {
        val numbers = listOf(
            0.0 to "0,00", -0.0 to "-0,00", -2.0 to "-2,00", 0.1 to "0,10", 12345.678 to "12.345,68", 1.0E15 to "1.000.000.000.000.000,00",
            Double.NaN to "NaN", Double.POSITIVE_INFINITY to "∞", Double.NEGATIVE_INFINITY to "-∞",
        )
        for ((locale, currency, words) in listOf(Triple("tr-TR", "USD", "ABD doları"), Triple("tr-TR", "TRY", "Türk lirası"), Triple("en-AT", "EUR", "euros"))) {
            // The separators are the ones that this Android level's own money format has.
            val own = NumberFormat.getInstance(ULocale.forLanguageTag(locale), NumberFormat.CURRENCYSTYLE)
            own.currency = Currency.getInstance(currency)
            val (group, decimal) = checkNotNull(Regex("1(\\D)234(\\D)50").find(own.format(1234.5))).destructured
            fun shown(digits: String) = digits.map { if (it == '.') group else if (it == ',') decimal else it }.joinToString("")
            for ((x, digits) in numbers) {
                formats.clear()
                assertEquals("first $x", "${shown(digits)} $words", text(locale, name(currency), x))
                for ((next, nextDigits) in numbers) assertEquals("$next after $x", "${shown(nextDigits)} $words", text(locale, name(currency), next))
            }
        }
    }

    @Test
    fun aHundredNumbersReplaceTheFormatterOnce() {
        val seen = List(100) { i ->
            assertTrue(checkNotNull(text("tr-TR", name("USD"), i.toDouble())).endsWith(",00 ABD doları"))
            checkNotNull(kept("tr-TR", name("USD")))
        }
        assertTrue("$api: ${seen[0]}", seen[0] is OlderNumberFormat)
        for (f in seen) assertSame(seen[0], f)
        // Another Intl.NumberFormat with the same options sends the same request: it finds the older formatter.
        text("tr-TR", name("USD"), 5.0)
        assertSame(seen[0], kept("tr-TR", name("USD")))
    }

    @Test
    fun aNameThatAndroidCanWriteKeepsItsFormatter() {
        for ((locale, skeleton) in listOf("ko-KR" to name("KRW"), "tr-TR" to "currency/USD .00 rounding-mode-half-up")) {
            text(locale, skeleton, 5.0)
            assertEquals("$locale $skeleton", api < 31, kept(locale, skeleton) is OlderNumberFormat)
        }
    }

    private fun number(thread: Int, i: Int) = (thread + 1) * 1000 + 100 + i + 0.25

    /** The root and every worker run JavaScript on threads of their own, and share the kept formatters. */
    @Test
    fun threadsThatMeetTheErrorTogetherShareOneFormatter() {
        val threads = 8
        val pool = Executors.newFixedThreadPool(threads)
        try {
            repeat(50) { round ->
                formats.clear()
                val start = CyclicBarrier(threads)
                val answers = List(threads) { n ->
                    pool.submit(Callable {
                        start.await(10, TimeUnit.SECONDS)
                        // Numbers of its own for each thread, with either sign: a shared state would mix them.
                        List(20) { i -> text("tr-TR", name("USD"), if (i % 2 == 0) number(n, i) else -number(n, i)) to kept("tr-TR", name("USD")) }
                    })
                }.map { it.get(20, TimeUnit.SECONDS) }
                val one = answers[0][0].second
                answers.forEachIndexed { n, numbers ->
                    numbers.forEachIndexed { i, (shown, f) ->
                        assertEquals("round $round", "${if (i % 2 == 0) "" else "-"}${n + 1}.${100 + i},25 ABD doları", shown)
                        assertSame("round $round", one, f)
                    }
                }
                assertTrue(one is OlderNumberFormat)
            }
        } finally {
            pool.shutdownNow()
        }
    }

    /** ICU rarely shows the damage of two numbers at once, so this looks at the lock itself. */
    @Test
    fun anOlderFormatterWritesOneNumberAtATime() {
        text("tr-TR", name("USD"), 1.0)
        val older = kept("tr-TR", name("USD")) as OlderNumberFormat
        var shown: String? = null
        val second = Thread { shown = text("tr-TR", name("USD"), 2.0) }
        synchronized(older) {
            second.start()
            val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
            while (second.state != Thread.State.BLOCKED && second.state != Thread.State.TERMINATED && System.nanoTime() < end) Thread.sleep(1)
            assertEquals(Thread.State.BLOCKED, second.state)
            assertEquals(null, shown)
            // The waiting thread does not hold up the other formatters: it has no second lock.
            var other: String? = null
            Thread { other = text("ko-KR", ".### rounding-mode-half-up", 3.0) }.apply { start() }.join(5_000)
            assertEquals("3", other)
        }
        second.join(10_000)
        assertEquals("2,00 ABD doları", shown)
    }

    @Test
    fun onlyThisErrorIsReplaced() {
        fun ask(skeleton: String, error: Throwable) = textUnlessIcuCannotName<String>(skeleton) { throw error }
        assertEquals("text", textUnlessIcuCannotName(name("USD")) { "text" })
        assertEquals(null, ask(name("USD"), AssertionError()))
        for (skeleton in listOf("currency/USD .00", "measure-unit/duration-day unit-width-full-name", ".###", "percent scale/100"))
            assertThrows(skeleton, AssertionError::class.java) { ask(skeleton, AssertionError()) }
        assertThrows(IllegalStateException::class.java) { ask(name("USD"), IllegalStateException()) }
        assertThrows(StackOverflowError::class.java) { ask(name("USD"), StackOverflowError()) }
    }

    /** No answer is an empty text in JavaScript. The older formatter is no way around a wrong option. */
    @Test
    fun aWrongOptionStillHasNoAnswer() {
        for (locale in listOf("tr-TR", "ko-KR")) for (wrong in listOf(name("USD") + " no-such-option", name("not a currency"), name("USD") + " sign-sometimes")) {
            assertEquals("$locale $wrong", null, text(locale, wrong, 5.0))
            assertEquals("$locale $wrong", null, kept(locale, wrong))
        }
        assertEquals("5,00 ABD doları", text("tr-TR", name("USD"), 5.0))
    }
}
