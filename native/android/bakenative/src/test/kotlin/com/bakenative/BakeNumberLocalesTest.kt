package com.bakenative

import android.icu.text.NumberFormat
import android.icu.text.PluralRules
import android.icu.util.Currency
import android.icu.util.ULocale
import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * What must hold in every locale, first of all on Android 9 to 11, where OlderNumberFormat puts a number together from
 * the text of several formatters: the number reads back as the rounded input, the sign is there once, and the currency or unit too.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberLocalesTest {
    private companion object {
        const val SYRIAC_DAY = "ܚܕ ܝܘܡܐ"
    }

    private class Style(val name: String, val tokens: String, val digits: String, val part: String?, val fraction: Int = 3) {
        val currency = tokens.substringAfter("currency/", "").take(3)
        /** The form that Android's own formatter writes alone. */
        val plain = if (currency == "") ".### rounding-mode-half-up" else "currency/$currency .00 rounding-mode-half-up"
    }

    private val api = RuntimeEnvironment.getApiLevel()
    private val locales = NumberFormat.getAvailableLocales().map { ULocale.forLocale(it).toLanguageTag() }.distinct().sorted()
    private val styles = listOf(
        Style("decimal", "", ".###", null),
        Style("percent", "percent scale/100", "precision-integer", "percent", 0),
        Style("currency", "currency/USD", ".00", "currency", 2),
        Style("currency code, accounting", "currency/USD unit-width-iso-code", ".00", "currency", 2),
        Style("currency name", "currency/USD unit-width-full-name", ".00", "currency", 2),
        Style("unit", "measure-unit/length-kilometer unit-width-short", ".###", "unit"),
        Style("unit per unit", "measure-unit/length-kilometer per-measure-unit/duration-hour unit-width-short", ".###", "unit"),
        Style("unit name", "measure-unit/duration-day unit-width-full-name", ".###", "unit"),
    )
    private val notations = listOf("", "scientific", "engineering", "compact-short", "compact-long")
    private val signs = listOf("", "always", "except-zero", "never")
    /** language, skeleton and value -> the word. Written by tests/e2e/intl-numbers/write.ts. */
    private val words = numberTable("number-words.tsv").associate { it.subList(0, 3) to it[3] }
    private val symbols = HashMap<Pair<String, String>, String>()
    private val separators = HashMap<Pair<String, String>, Map<String, String>>()
    private val values = listOf(0.0, 1.0, 2.0, -2.0, -0.254, 12345.678, -9876543.21, 99999.6, 2000000.0)

    @Test
    fun everyLocaleShowsTheNumberTheSignAndTheUnit() {
        val faults = LinkedHashMap<String, MutableList<String>>()
        var checks = 0
        for (locale in locales) for (style in styles) for (notation in notations) for (sign in signs) {
            // Each pair of options, not each three: a sign other than the default only with two notations.
            if (sign != "" && notation != "" && notation != "compact-short") continue
            val skeleton = skeleton(style, notation, sign)
            for (x in values) {
                checks++
                val parts = numberParts(locale, skeleton, x.toRawBits())
                val fault = if (parts == null) "no answer" else fault(locale, style, notation, sign, x, parts) ?: continue
                faults.getOrPut("$fault, ${style.name}") { ArrayList() } +=
                    "$locale [$skeleton] $x: ${parts?.joinToString("|") { "${it.first}:${it.second}" }}"
            }
        }
        println("API $api: ${locales.size} locales, $checks numbers, ${faults.values.sumOf { it.size }} faults")
        for ((kind, rows) in faults) println("  ${rows.size} $kind in ${rows.map { it.substringBefore(' ') }.distinct().size} locales: ${rows.first()}")
        assertTrue("only ${locales.size} locales", locales.size > 500)
        assertEquals("", faults.entries.joinToString("\n") { "${it.value.size} ${it.key}: ${it.value.take(3)}" })
    }

    /** Whether a currency has a name depends on the locale and the currency: tr-TR has a pattern of its own for each. */
    @Test
    fun everyLocaleNamesEachCommonCurrency() {
        val faults = ArrayList<String>()
        var checks = 0
        for (locale in locales) {
            val own = Currency.getInstance(ULocale.addLikelySubtags(ULocale.forLanguageTag(locale)))?.currencyCode
            for (code in listOf("USD", "EUR", "GBP", "JPY", "KRW", "CHF", "TRY", "PTE", "ESP", own).filterNotNull().distinct()) {
                val style = Style("currency name", "currency/$code unit-width-full-name", ".00", "currency", 2)
                for (sign in listOf("", "always")) for (x in listOf(1.0, -12345.678)) {
                    checks++
                    val parts = numberParts(locale, skeleton(style, "", sign), x.toRawBits())
                    val fault = if (parts == null) "no answer" else fault(locale, style, "", sign, x, parts) ?: continue
                    faults += "$locale $code $sign $x: $fault ${parts?.joinToString("|") { "${it.first}:${it.second}" }}"
                }
                // A value without digits can be the first one that a formatter gets.
                BakeNativeIntl.numberFormats.clear()
                for (x in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, 0.0)) {
                    checks++
                    val parts = numberParts(locale, skeleton(style, "", ""), x.toRawBits())
                    val types = parts?.map { it.first }?.filter { it != "literal" }?.sorted()
                    val fault = when {
                        parts == null -> "no answer"
                        x == 0.0 -> fault(locale, style, "", "", x, parts)
                        types == listOf("currency", if (x.isNaN()) "nan" else "infinity") + (if (x < 0) listOf("minusSign") else emptyList()) -> null
                        else -> "other parts"
                    } ?: continue
                    faults += "$locale $code $x: $fault ${parts?.joinToString("|") { "${it.first}:${it.second}" }}"
                }
            }
        }
        println("API $api, names: $checks numbers, ${faults.size} faults in ${faults.map { it.substringBefore(' ') }.distinct().size} locales")
        assertEquals("", faults.take(20).joinToString("\n"))
    }

    @Test
    fun aRowThatHidesSomethingIsAFault() {
        val broken = "minusSign:-|currency:TRY|literal: |integer:12|group:,|integer:345|decimal:.|fraction:6|literal: |currency:Turkish Lira|fraction:8"
        val right = "-12,345.68 Turkish Lira"
        assertEquals(null, nameFault("TRY", broken, right))
        // Chromium no longer writes it twice, no row for a doubled currency, and a doubled one of our own.
        assertTrue(nameFault("TRY", "minusSign:-|integer:12|group:,|integer:345|decimal:.|fraction:68|literal: |currency:Turkish Lira", right) != null)
        assertTrue(nameFault(null, broken, right) != null)
        assertTrue(nameFault("TRY", broken, "-TRY 12,345.68 Turkish Lira") != null)
        assertTrue(nameFault("TRY", broken, "-12.345,68 Turkish Lira") != null)
        val name = styles.first { it.name == "currency name" }
        val once = checkNotNull(numberParts("tr-TR", skeleton(name, "", ""), 2.0.toRawBits()))
        assertEquals(null, fault("tr-TR", name, "", "", 2.0, once))
        assertTrue(fault("tr-TR", name, "", "", 2.0, listOf("currency" to "$") + once) != null)
        assertTrue(fault("tr-TR", name, "", "", 2.0, once.map { if (it.first == "currency") it.first to "$ ${it.second}" else it }) != null)
        // A name that begins with its symbol, "CFA Fraŋ", hides no second symbol before it.
        val franc = Style("currency name", "currency/XOF unit-width-full-name", ".00", "currency", 2)
        val own = checkNotNull(numberParts("dje", skeleton(franc, "", ""), 2.0.toRawBits()))
        val symbol = checkNotNull(numberParts("dje", franc.plain, 2.0.toRawBits())).first { it.first == "currency" }.second
        assertEquals(null, fault("dje", franc, "", "", 2.0, own))
        for (space in listOf(" ", "\u00a0"))
            assertTrue(fault("dje", franc, "", "", 2.0, own.map { if (it.first == "currency") it.first to symbol + space + it.second else it }) != null)
        assertTrue(fault("dje", franc, "", "", 2.0, listOf("currency" to symbol) + own) != null)
    }

    /** What the check must refuse, in the locales where a number was once lost. */
    @Test
    fun aLostSignDigitOrUnitIsAFault() {
        for (locale in listOf("ccp", "de-AT", "ar")) for (name in listOf("currency name", "unit name", "unit")) for (notation in listOf("", "compact-short")) {
            val style = styles.first { it.name == name }
            fun check(parts: List<Pair<String, String>>) = fault(locale, style, notation, "", -9876543.21, parts)
            val parts = checkNotNull(numberParts(locale, skeleton(style, notation, ""), (-9876543.21).toRawBits()))
            assertEquals("$locale $name $notation", null, check(parts))
            val first = parts.indexOfFirst { it.first == "integer" }
            val digit = Character.digit(parts[first].second.codePointAt(0), 10)
            val zero = parts[first].second.codePointAt(0) - digit
            val rest = parts[first].second.substring(Character.charCount(zero))
            val wrong = String(Character.toChars(zero + (digit + 5) % 10)) + rest
            for (broken in listOf(
                parts.filter { it.first != "minusSign" },
                parts.filter { it.first != style.part },
                parts.toMutableList().also { it[first] = "integer" to wrong },
                parts.filter { it.first == style.part },
                parts.map { if (it.first == "decimal") it.first to "'" else it },
                parts.map { if (it.first == "group") it.first to "'" else it },
            ).filter { it != parts }) assertTrue("$locale $name $notation accepts $broken", check(broken) != null)
        }
        // "Two days" for 2 is a word; for 2 million days it is a lost number.
        val days = styles.first { it.name == "unit name" }
        val two = checkNotNull(numberParts("ar", skeleton(days, "", ""), (-2.0).toRawBits()))
        assertEquals(listOf("unit"), two.map { it.first })
        assertEquals(null, fault("ar", days, "", "", -2.0, two))
        assertTrue(fault("ar", days, "compact-short", "", 2000000.0, two) != null)
        assertTrue(fault("ar", days, "", "", 1.0, two) != null)
        // Syriac has a word for one day only.
        val one = listOf("unit" to SYRIAC_DAY)
        assertEquals(api == 35, fault("syr", days, "", "", 1.0, one) == null)
        for (x in values - 1.0) assertTrue("$x", fault("syr", days, "", "", x, one) != null)
        // The hyphen in Nheengatu's "million" hides neither a lost sign nor a lost number.
        val million = listOf("minusSign" to "-", "integer" to "2", "literal" to " ", "compact" to "miliãu", "minusSign" to "-", "compact" to "ita")
        assertEquals(null, fault("yrl", styles[0], "compact-long", "", -2000000.0, million))
        assertTrue(fault("yrl", styles[0], "compact-long", "", -2000000.0, million.drop(1)) != null)
        assertTrue(fault("yrl", styles[0], "compact-long", "", -2000000.0, million.filter { it.first != "integer" }) != null)
        assertTrue(fault("pt", styles[0], "compact-long", "", -2000000.0, million) != null)
    }

    private fun skeleton(style: Style, notation: String, sign: String): String {
        val prefix = if ("accounting" in style.name) "sign-accounting" else "sign"
        // Hermes has no accounting form of "never".
        val signToken = if (sign == "never") "sign-never" else if (sign != "") "$prefix-$sign" else if (prefix != "sign") prefix else ""
        // A compact number without digit options has its own rounding.
        val digits = if (notation.startsWith("compact")) "" else style.digits
        return listOf(style.tokens, notation, digits, "rounding-mode-half-up", signToken).filter { it != "" }.joinToString(" ")
    }

    private fun fault(locale: String, style: Style, notation: String, sign: String, x: Double, parts: List<Pair<String, String>>): String? {
        fun text(type: String) = parts.filter { it.first == type }.joinToString("") { it.second }
        // A digit outside the number is a number that was not recognized.
        for (type in listOf("literal", "compact", "currency", "unit", "percentSign", "minusSign", "plusSign"))
            if (digits(text(type)).any { it >= 0 }) return "digits in \"$type\""
        if (style.part == "percent") {
            if (listOf("percentSign", "unit").all { text(it) == "" }) return "no percent sign"
        } else if (style.part != null && text(style.part) == "") return "no ${style.part}"
        if (style.name == "currency name") {
            val own = parts.filter { it.first == "currency" }.map { it.second }
            val symbol = symbols.getOrPut(locale to style.currency) {
                checkNotNull(numberParts(locale, style.plain, 1.0.toRawBits())).first { it.first == "currency" }.second
            }
            // A name can begin with the symbol: "CFA Fraŋ". Then it is one of the phone's own names.
            val withSymbol = own.size == 1 && (own[0].startsWith("$symbol ") || own[0].startsWith("$symbol\u00a0"))
            if (own.size != 1 || withSymbol && own[0] !in names(locale, style.currency)) return "currency twice"
        }
        // Arabic has one word for "two days". Only the words that Chromium writes for these very options are allowed.
        val word = words[listOf(ULocale.forLanguageTag(locale).language, skeleton(style, notation, sign), "%.3f".format(Locale.ROOT, x))]
        if (word != null && parts == listOf("unit" to word)) return null
        // Chromium has no Syriac. Android 15 has, and writes "one day" in one word like ICU 78.3.
        if (api == 35 && locale.startsWith("syr") && style.name == "unit name" && x == 1.0 && parts == listOf("unit" to SYRIAC_DAY)) return null

        if (!isRounded(style, notation, x, digits(text("integer")), digits(text("fraction")), exponent(parts))) return "wrong number"
        val plain = separators.getOrPut(locale to style.currency) { separators(checkNotNull(numberParts(locale, style.plain, 1234567.891.toRawBits()))) }
        separators(parts).forEach { (type, text) -> if (plain[type] != null && plain[type] != text) return "$type \"$text\", not \"${plain[type]}\"" }
        val zero = (digits(text("integer")) + digits(text("fraction"))).all { it == 0 }
        val expected = when {
            sign == "never" || sign == "except-zero" && zero -> ""
            x < 0 -> "-"
            sign == "" -> ""
            else -> "+"
        }
        val shown = parts.mapIndexedNotNull { i, (type, text) ->
            // ICU takes the hyphen in Nheengatu's word for a million, "miliãu-ita", for a sign.
            if (locale.startsWith("yrl") && text == "-" && parts.getOrNull(i - 1)?.first == "compact") null
            else when (type) {
                "minusSign" -> if (text in listOf("-", "\u2212")) "-" else "minus \"$text\""
                "plusSign" -> if (text == "+") "+" else "plus \"$text\""
                else -> null
            }
        }.joinToString("")
        val brackets = text("literal").filter { it in "()" }
        return if (shown == expected && brackets == "") null
        else if ("accounting" in style.name && expected == "-" && shown == "" && brackets == "()") null
        else "sign \"$shown$brackets\" for \"$expected\""
    }

    private fun names(locale: String, currency: String): List<String> {
        val l = ULocale.forLanguageTag(locale)
        return PluralRules.forLocale(l).keywords.map {
            Currency.getInstance(currency).getName(l, Currency.PLURAL_LONG_NAME, it, BooleanArray(1))
        }
    }

    /**
     * The group and the decimal separator. Chromium writes the same ones in every form of an amount: with the symbol, the
     * code or the name, with any sign and in any notation, in each of its locales. Money can have others than numbers.
     */
    private fun separators(parts: List<Pair<String, String>>) = parts.filter { it.first == "group" || it.first == "decimal" }.toMap()

    private fun exponent(parts: List<Pair<String, String>>): Int {
        val e = digits(parts.filter { it.first == "exponentInteger" }.joinToString("") { it.second }).fold(0) { n, d -> n * 10 + d }
        return if (parts.any { it.first == "exponentMinusSign" }) -e else e
    }

    private fun isRounded(style: Style, notation: String, x: Double, integer: List<Int>, fraction: List<Int>, exponent: Int): Boolean {
        if (integer.isEmpty() || (integer + fraction).any { it < 0 }) return false
        val shown = BigDecimal((integer + fraction).joinToString("").toBigInteger(), fraction.size)
        val v = BigDecimal.valueOf(Math.abs(x)).movePointRight(if (style.part == "percent") 2 else 0)
        return when (notation) {
            "" -> shown.compareTo(v.setScale(style.fraction, RoundingMode.HALF_UP)) == 0
            "scientific", "engineering" -> {
                val limit = BigDecimal.TEN.pow(if (notation == "scientific") 1 else 3)
                val unit = BigDecimal.ONE.scaleByPowerOfTen(exponent - style.fraction)
                shown < limit && (v.signum() == 0 || shown >= BigDecimal.ONE) && exponent % (if (notation == "scientific") 1 else 3) == 0 &&
                    (shown.scaleByPowerOfTen(exponent) - v).abs() <= unit.multiply(BigDecimal("0.5"))
            }
            // Two digits, or all digits of the whole part. The word says the power of ten, which only a reader knows.
            else -> (0..15).any { power ->
                val y = v.movePointLeft(power)
                val whole = maxOf(0, y.precision() - y.scale())
                val rounded = if (whole >= 2) y.setScale(0, RoundingMode.HALF_UP) else y.round(MathContext(2, RoundingMode.HALF_UP))
                shown.compareTo(rounded) == 0
            }
        }
    }

    /** The values of the digits, by code point: Chakma digits are outside the 16-bit characters. Another character is -1. */
    private fun digits(s: String) = s.codePoints().toArray().map { Character.digit(it, 10) }
}
