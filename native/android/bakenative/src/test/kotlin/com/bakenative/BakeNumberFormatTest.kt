package com.bakenative

import java.io.File
import java.math.BigDecimal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Every number option, alone and in pairs, against Chromium, on the ICU of each Android version: Robolectric runs
 * Android's own classes and language data. `chromium.tsv` is written by tests/e2e/intl-numbers/write.ts.
 *
 * An older Android has older language data, so some words, spaces and symbols differ. Each such row is in
 * `older-data.tsv`, by API level, with the text that Android shows. A new difference fails, and so does a listed
 * row whose value, sign, currency or percent sign is wrong.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberFormatTest {
    private data class Row(val locale: String, val name: String, val value: String, val skeleton: String, val chromium: String)

    private val api = RuntimeEnvironment.getApiLevel()

    @Test
    fun everyNumberOptionMatchesChromiumOrIsOlderLanguageData() {
        val listed = read("older-data.tsv").filter { api.toString() in it[0].split(',') }
            .associate { it.subList(1, 4) to it[4] }.toMutableMap()
        val faults = ArrayList<String>()
        val new = ArrayList<String>()
        var same = 0
        var withoutUnit = 0
        for ((locale, name, value, skeleton, chromium) in read("chromium.tsv").map { Row(it[0], it[1], it[2], it[3], it[4]) }) {
            val shown = visible(format(locale, skeleton, value))
            val old = listed.remove(listOf(locale, name, value))
            val twice = currencyNames[locale to skeleton.substringAfter("currency/", "").take(3)]?.takeIf { "full-name" in skeleton }
            if (old == null && if (twice != null) nameFault(twice.first, chromium, shown.replace(Regex("(^|\\|)[a-zA-Z]+:"), "")) == null else shown == chromium) same++
            else if (hasNoUnit(name)) {
                if (shown != "no answer") faults += "$locale $name $value: $shown"
                withoutUnit++
            } else if (isFault(skeleton, value, shown, chromium)) faults += "$locale $name $value: shown $shown, Chromium $chromium"
            else if (shown != old) new += listOf(api, locale, name, value, shown).joinToString("\t")
        }
        println("API $api: $same as Chromium, ${faults.size} faults, ${new.size} new differences, $withoutUnit refused for their unit")
        File("build/intl-numbers").mkdirs()
        File("build/intl-numbers/$api.tsv").writeText(new.joinToString("") { "$it\n" })
        assertEquals("wrong numbers", "", faults.joinToString("\n"))
        assertEquals("differences not in older-data.tsv (all: build/intl-numbers/$api.tsv)", "", new.take(40).joinToString("\n"))
        assertTrue("rows of older-data.tsv that are not needed: ${listed.keys}", listed.isEmpty())
    }

    /** Being on the list excuses words, spaces and the place of a symbol, never these. */
    @Test
    fun aListedRowWithAWrongNumberStillFails() {
        val rows = read("chromium.tsv").associate { it.subList(0, 3) to it.subList(3, 5) }
        var changed = 0
        for (row in read("older-data.tsv").filter { api.toString() in it[0].split(',') }) {
            val (value, shown) = row.subList(3, 5)
            val (skeleton, chromium) = rows.getValue(row.subList(1, 4))
            for (wrong in wrongNumbers(shown)) {
                assertTrue("$row as $wrong is not a fault", isFault(skeleton, value, wrong, chromium))
                changed++
            }
        }
        assertTrue("no listed row was changed", changed > 0)
    }

    /** The text without its sign, without its currency, without its percent sign, and with another digit. */
    private fun wrongNumbers(shown: String): List<String> {
        val parts = shown.split('|')
        val without = listOf("minusSign", "plusSign", "currency").map { type -> parts.filterNot { it.startsWith("$type:") } }
        // 1235 becomes 6235, in the locale's own digits.
        val digit = parts.toMutableList()
        val at = digit.indexOfFirst { it.startsWith("integer:") }
        if (at >= 0) {
            val number = digit[at].substringAfter(':')
            digit[at] = "integer:" + (number[0] - latin(number[0]) + (latin(number[0]) + 5) % 10) + number.substring(1)
        }
        return (without.map { it.joinToString("|") } + shown.replace(Regex("[%٪]"), "") + digit.joinToString("|")).filter { it != shown }
    }

    /** ICU 60 has no petabyte. No answer, never the number alone: Hermes makes a RangeError of it. */
    private fun hasNoUnit(name: String) = api == 28 && ("petabyte" in name || name.startsWith("rare+") || name == "units per-rare")

    // ---- What older language data may not change

    private fun isFault(skeleton: String, value: String, shown: String, chromium: String): Boolean {
        val a = parts(shown)
        val b = parts(chromium)
        return signs(a) != signs(b) || symbol(a["currency"]) != symbol(b["currency"]) || a["unit"].isNullOrEmpty() != b["unit"].isNullOrEmpty() ||
            // Where Chromium has the word "percent", the sign says the same.
            (percent(chromium) && !percent(shown)) || ("nan" in a) != ("nan" in b) || ("infinity" in a) != ("infinity" in b) ||
            !(sameNumber(a, b) || "compact-" in skeleton && isRounded(a, value, "scale/100" in skeleton))
    }

    private fun parts(s: String): Map<String, String> =
        s.split('|').groupBy({ it.substringBefore(':') }, { it.substringAfter(':') }).mapValues { it.value.joinToString("") }

    private fun signs(p: Map<String, String>) =
        listOf(p["minusSign"], p["plusSign"], p["exponentMinusSign"], p["literal"]?.filter { it in "()" }.orEmpty())

    /** A currency symbol without its direction marks. */
    private fun symbol(s: String?) = s?.replace(Regex("""\\u[0-9a-f]{4}"""), "")

    private fun percent(s: String) = '%' in s || '٪' in s

    private fun sameNumber(a: Map<String, String>, b: Map<String, String>): Boolean =
        a["exponentInteger"]?.map(::latin) == b["exponentInteger"]?.map(::latin) &&
            a["fraction"]?.length == b["fraction"]?.length &&
            (number(a) ?: BigDecimal.TEN).compareTo(number(b) ?: BigDecimal.TEN) == 0

    /**
     * 1234 is "1234" in Chromium and "1,2 Tsd." in older German: another power of ten, the same value. So the digits
     * times some power of ten must be the value, rounded to the last digit that shows.
     */
    private fun isRounded(p: Map<String, String>, value: String, percent: Boolean): Boolean {
        val shown = number(p)?.takeIf { it.signum() != 0 } ?: return false
        val x = value.toBigDecimal().abs().movePointRight(if (percent) 2 else 0)
        val lastDigit = p["fraction"].orEmpty().length
        return (0..15).any { power ->
            (shown.movePointRight(power) - x).abs() <= BigDecimal("0.5").movePointRight(power - lastDigit)
        }
    }

    private fun number(p: Map<String, String>): BigDecimal? =
        p["integer"]?.let { BigDecimal(it.map(::latin).joinToString("") + "." + p["fraction"].orEmpty().map(::latin).joinToString("") + "0") }

    private fun latin(c: Char) = Character.digit(c, 10)

    // ---- Files and calls

    private fun read(file: String) = checkNotNull(javaClass.getResource("/intl-numbers/$file")).readText().lines()
        .filter { it.isNotEmpty() && !it.startsWith("#") }.map { it.split('\t') }

    /** JavaScript's NaN can have any bits, the sign bit too. */
    private fun format(locale: String, skeleton: String, value: String): String =
        numberParts(locale, skeleton, if (value == "NaN") -1L shl 51 else value.toDouble().toRawBits())
            ?.joinToString("|") { "${it.first}:${it.second}" } ?: "no answer"

    /** Every unit that ECMA-402 allows. The support page names the missing ones. */
    @Test
    fun everyUnitOfTheStandardIsShown() {
        val rows = read("chromium.tsv").filter { it[0] == "en-US" && it[1].matches(Regex("unit [a-z-]+")) }
        assertEquals(45, rows.size)
        val missing = rows.filter { "unit:" !in format(it[0], it[3], it[2]) }.map { it[1].removePrefix("unit ") }
        assertEquals(if (api == 28) listOf("petabyte") else emptyList<String>(), missing)
    }

    /** ICU 60 has no percent as a unit either. The short texts are Chromium's: it writes only the sign for a percent per second. */
    @Test
    fun aUnitThatTheDeviceDoesNotHaveIsNeverLeftOut() {
        val rows = listOf(
            Triple("digital-petabyte", "short", null), Triple("digital-petabyte per-measure-unit/duration-second", "short", null),
            Triple("mass-gram per-measure-unit/digital-petabyte", "short", null), Triple("length-meter per-measure-unit/concentr-percent", "short", null),
            Triple("concentr-percent per-measure-unit/duration-second", "full-name", null),
            Triple("concentr-percent per-measure-unit/duration-second", "short", "5%"), Triple("concentr-percent per-measure-unit/duration-second", "narrow", "5%"),
        )
        for ((units, width, expected) in rows) for (textOnly in listOf(0.0, 1.0)) {
            val shown = numberParts("en-US", "measure-unit/$units unit-width-$width .### rounding-mode-half-up", 5.0.toRawBits(), textOnly)?.joinToString("") { it.second }
            if (expected != null || api == 28) assertEquals("$units $width", expected, shown)
            else assertTrue("$units $width: $shown", shown != null && shown != "5")
        }
    }
}
