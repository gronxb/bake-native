package com.bakenative

import android.icu.text.NumberFormat
import android.icu.util.ULocale
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Money keeps the separators of the phone's own locale data, which can be older than Chromium's. BakeNumberLocalesTest
 * checks that every form of an amount has the same ones; here they are compared with Chromium. The source of a locale
 * that Chromium has no data for, though it names it (az, bs, kk, uz, sd), is ICU 78.3.
 *
 * Each difference has a row: API level, locale, currencies, the phone's text, the text of the source, the source.
 * A new, a changed and an unneeded row fail.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeMoneyTest {
    private val api = RuntimeEnvironment.getApiLevel()
    private val locales = NumberFormat.getAvailableLocales().map { ULocale.forLocale(it).toLanguageTag() }.toSet()

    private fun parts(locale: String, options: String, x: Double) =
        checkNotNull(numberParts(locale, "$options rounding-mode-half-up", x.toRawBits())) { "$locale $options" }

    /** The number without its currency, in Latin digits. */
    private fun number(parts: List<Pair<String, String>>) =
        parts.filter { it.first in listOf("integer", "group", "decimal", "fraction") }.joinToString("") { it.second }
            .codePoints().toArray().joinToString("") {
                if (Character.isDigit(it)) "${Character.digit(it, 10)}" else visible(String(Character.toChars(it)))
            }

    private fun compare(file: String, rows: List<List<String>>, checks: Int) {
        println("API $api, $file: $checks checked, ${rows.size} rows of older language data")
        File("build/intl-numbers").mkdirs()
        File("build/intl-numbers/$api-$file").writeText(rows.joinToString("") { it.joinToString("\t") + "\n" })
        val listed = numberTable(file).filter { it[0] == "$api" }
        assertEquals(listed.map { it.joinToString("\t") }.sorted().joinToString("\n"), rows.map { it.joinToString("\t") }.sorted().joinToString("\n"))
    }

    @Test
    fun theSeparatorsOfMoneyAreTheSourcesOrListed() {
        val rows = LinkedHashMap<List<String>, MutableList<String>>()
        var checks = 0
        for ((source, expected, ids) in numberTable("money.tsv")) for (id in ids.split(' ')) {
            val (locale, currency) = id.split('/')
            if (locale !in locales) continue
            checks++
            val shown = number(parts(locale, "currency/$currency .00", 1234567.891))
            // Only separators can be a row, never a digit.
            assertEquals("$id $shown", "123456789", plainDigits(shown))
            if (shown != expected) rows.getOrPut(listOf(locale, shown, expected, source)) { ArrayList() } += currency
        }
        compare("older-money.tsv", rows.map { (key, currencies) -> listOf("$api", key[0], currencies.joinToString(",")) + key.drop(1) }, checks)
    }

    private fun plainDigits(s: String) = s.replace(Regex("""\\u[0-9a-f]{4}"""), "").filter { it.isDigit() }

    /**
     * Where the source writes the currency twice, only that differs: the digits, separators, sign and name are its own,
     * or a row says what an older Android shows.
     */
    @Test
    fun aCurrencyThatIsWrittenTwiceElsewhereIsWrittenOnce() {
        val here = currencyNames.filterKeys { it.first in locales }
        val rows = here.mapNotNull { (key, row) ->
            val (locale, currency) = key
            val shown = visible(parts(locale, "currency/$currency unit-width-full-name .00", -12345.678).joinToString("") { it.second })
            assertTrue("$key: ${row.second} needs no row", nameFault(row.first, row.second, "") != "a row that is not needed")
            if (nameFault(row.first, row.second, shown) == null) null else listOf("$api", locale, currency, shown, nameOnce(row.first, row.second))
        }
        compare("older-names.tsv", rows, here.size)
    }

    /** One amount never mixes the phone's separators with those of the web. */
    @Test
    fun everyFormOfAnAmountHasThePhonesSeparators() {
        // The phone's data are older there: 12,345.68 in en-DE and 12.345,68 in en-AT is what Chromium shows.
        val (locale, comma) = when (api) {
            28 -> "en-DE" to true
            30 -> "en-AT" to false
            else -> return
        }
        val (group, decimal) = if (comma) "." to "," else "," to "."
        val forms = listOf("", "unit-width-iso-code", "unit-width-narrow", "unit-width-full-name", "sign-always", "sign-accounting")
        for (form in forms) assertEquals("$form", "12${group}345${decimal}68", number(parts(locale, "currency/EUR $form .00", -12345.678)))
        for (form in listOf("", "unit-width-full-name", "sign-always")) {
            assertEquals("compact $form", "1${decimal}2", number(parts(locale, "currency/EUR $form compact-short", 1234567.0)))
            assertEquals("scientific $form", "1${decimal}23", number(parts(locale, "currency/EUR $form scientific .00", 1234567.0)))
        }
        val name = parts(locale, "currency/EUR unit-width-full-name .00", -12345.678).joinToString("") { it.second }
        assertEquals("-12${group}345${decimal}68 euros", name)
    }

    @Test
    fun koreanAndAustrianGermanHaveNoRow() {
        for (locale in listOf("ko", "ko-KR", "de-AT")) for (currency in listOf("KRW", "EUR", "USD"))
            assertEquals("$locale $currency", if (locale == "de-AT") "1.234.567,89" else "1,234,567.89", number(parts(locale, "currency/$currency .00", 1234567.891)))
        // "kok" (Konkani) is another language and may have rows.
        for (file in listOf("older-money.tsv", "older-names.tsv")) for (row in numberTable(file))
            assertTrue("$file: $row", row[1] != "de-AT" && row[1].substringBefore('-') != "ko")
    }
}
