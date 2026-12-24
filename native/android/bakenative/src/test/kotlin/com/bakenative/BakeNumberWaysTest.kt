package com.bakenative

import android.icu.text.CompactDecimalFormat
import android.icu.text.DecimalFormat
import android.icu.text.NumberFormat
import android.icu.util.Currency
import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode
import java.text.FieldPosition
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** OlderNumberFormat has quick ways for common numbers. Each must give what the way for every number gives. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberWaysTest {
    private val api = RuntimeEnvironment.getApiLevel()
    private val locales = NumberFormat.getAvailableLocales().map { ULocale.forLocale(it) }.distinctBy { it.toLanguageTag() }
    private val units = listOf("length-kilometer", "duration-day", "temperature-celsius", "volume-liter", "digital-byte")
    private val names = listOf("USD", "EUR", "KRW").map { "currency/$it unit-width-full-name" }
    /** From API 31 on, the class writes nothing but names of currencies. */
    private val styles = if (api >= 31) names else names + units.flatMap { unit -> listOf("short", "narrow", "full-name").map { "measure-unit/$unit unit-width-$it" } } +
        "measure-unit/length-kilometer per-measure-unit/duration-hour unit-width-short" +
        "measure-unit/length-kilometer per-measure-unit/duration-hour unit-width-full-name"
    /** The first one with each style, the others with three of them. The last one makes 1 to "01.00". */
    private val digits = listOf(".###", ".00", "precision-integer", "@##", ".### group-off", ".00 integer-width/+00")
    private val values = listOf(
        0.0, -0.0, 1.0, -1.0, 2.0, -2.0, 5.0, 11.0, 21.0, 1.5, 0.5, 1.996, 0.004, 1234.5, -1234.5, 12345678.9, 1e15,
        Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY,
    )

    private fun unitOf(id: String): MeasureUnit? =
        MeasureUnit.getAvailable(id.substringBefore('-')).firstOrNull { it.subtype == id.substringAfter('-') }

    private fun show(p: NumberParts) = p.types.indices.joinToString("|") { "${p.types[it]}:${visible(p.texts[it])}" }

    @Test
    fun oneCallGivesTheSameAsThePieces() {
        val differ = LinkedHashMap<String, MutableList<String>>()
        val unitFirst = sortedSetOf<String>()
        val marks = HashMap<String, Int>()
        var checks = 0
        for (locale in locales) for (style in styles) for (digit in digits) {
            if (digit != digits[0] && style != styles[0] && style != styles.getOrNull(3) && style != styles.getOrNull(8)) continue
            val f = OlderNumberFormat(locale, NumberOptions.read("$style $digit rounding-mode-half-up"), ::unitOf)
            for (x in values) {
                checks++
                val quick = f.format(x)
                val pieces = f.inPieces(x, x < 0 || 1 / x < 0)
                if (show(quick) != show(pieces))
                    differ.getOrPut(locale.toLanguageTag()) { ArrayList() } += "$style $digit $x: ${show(quick)}, not ${show(pieces)}"
                if (quick.types.firstOrNull() == "unit" && "integer" in quick.types) unitFirst += locale.language
                if (quick.texts.any { t -> t.any { Character.getType(it) == Character.FORMAT.toInt() } }) marks.merge(locale.language, 1, Int::plus)
            }
        }
        println("API $api, one call: ${locales.size} locales, $checks numbers, ${differ.values.sumOf { it.size }} differ in ${differ.size} locales")
        println("  the unit stands first in: ${unitFirst.joinToString(" ")}; direction marks: ar ${marks["ar"]}, fa ${marks["fa"]}, he ${marks["he"]}")
        for ((locale, rows) in differ) println("  $locale ${rows.size}: ${rows.first()}")
        assertTrue("only ${locales.size} locales", locales.size > 500)
        // Without these the test would not see a unit in front of the number, or a mark beside it.
        if (api < 31) assertTrue("$unitFirst", unitFirst.containsAll(listOf("ko", "ja", "zh")))
        if (api < 31) assertTrue("$marks", listOf("ar", "fa", "he").all { it in marks })
        assertEquals("", differ.entries.joinToString("\n") { "${it.key} ${it.value.size}: ${it.value.first()}" })
    }

    /** Android 9 and 10 find the plural form in another way from the third number on. Chromium gives these texts each time. */
    @Test
    fun aFormatterGivesTheSameTextEachTime() {
        val chromium = mapOf(
            "en-US" to "1.00 US dollars", "cs" to "1,00 amerického dolaru", "bs" to "1,00 američkih dolara",
            "lv" to "1,00 ASV dolārs", "fr" to "1,00 dollar des États-Unis",
        )
        for ((locale, text) in chromium) for (sign in listOf("", " sign-always")) {
            val f = OlderNumberFormat(ULocale(locale), NumberOptions.read("currency/USD unit-width-full-name .00 rounding-mode-half-up$sign"), ::unitOf)
            for (time in 1..8) assertEquals("$locale, time $time", if (sign == "") text else "+$text", visible(f.format(1.0).texts.joinToString("")).replace("\\u00a0", " "))
        }
        val faults = ArrayList<String>()
        var checks = 0
        for (locale in locales) for (style in styles + if (api < 31) listOf("compact-long", "currency/EUR", "percent scale/100") else emptyList()) {
            val kept = OlderNumberFormat(locale, NumberOptions.read("$style .00 rounding-mode-half-up"), ::unitOf)
            for (x in listOf(5.0, 6.0, 7.0, 8.0)) kept.format(x)
            for (x in listOf(1.0, -1.0, 2.0, 1.5, 0.0)) {
                checks++
                val first = show(OlderNumberFormat(locale, NumberOptions.read("$style .00 rounding-mode-half-up"), ::unitOf).format(x))
                val later = show(kept.format(x))
                if (first != later) faults += "$locale [$style] $x: $later, at first $first"
            }
        }
        println("API $api, each time: $checks numbers, ${faults.size} differ")
        assertEquals("", faults.take(10).joinToString("\n"))
    }

    /** A compact number is rounded where Android itself cuts it, in every locale and size, and a tie goes up. */
    @Test
    fun everyCompactNumberIsRoundedHalfUp() {
        val faults = ArrayList<String>()
        var checks = 0
        var ties = 0
        for (locale in locales) for ((name, style) in listOf("short" to CompactDecimalFormat.CompactStyle.SHORT, "long" to CompactDecimalFormat.CompactStyle.LONG)) {
            // Android's own count for this very value: the whole digits, cut and not rounded.
            val cut = CompactDecimalFormat.getInstance(locale, style)
            cut.maximumFractionDigits = 0
            cut.roundingMode = BigDecimal.ROUND_DOWN
            val right = CompactDecimalFormat.getInstance(locale, style)
            for (zeros in listOf("", " integer-width/+0000")) {
                if (zeros != "") right.minimumIntegerDigits = 4
                val f = OlderNumberFormat(locale, NumberOptions.read("compact-$name$zeros rounding-mode-half-up"), ::unitOf)
                for (whole in 0..21) for (v in listOf("1", "125", "145", "995", "1245", "9965", "12345", "99995", "99996", "1234565", "9".repeat(17))) {
                    val x = BigDecimal(v).let { it.scaleByPowerOfTen(whole - it.precision()) }.toDouble()
                    val value = BigDecimal.valueOf(x)
                    val place = FieldPosition(NumberFormat.Field.INTEGER)
                    val text = cut.format(value, StringBuffer(), place).toString()
                    val count = maxOf(2, text.substring(place.beginIndex, place.endIndex).dropWhile { Character.digit(it, 10) == 0 }.codePoints().filter { Character.isDigit(it) }.count().toInt())
                    if (value.stripTrailingZeros().let { it.precision() == count + 1 && it.unscaledValue().toLong() % 5 == 0L }) ties++
                    val expected = right.format(value.round(MathContext(count, RoundingMode.HALF_UP)))
                    val got = f.format(x).texts.joinToString("")
                    checks++
                    if (bareText(got) != bareText(expected)) faults += "$locale $name$zeros $value: ${visible(got)}, not ${visible(expected)}"
                }
            }
        }
        println("API $api, compact: $checks numbers, $ties ties, ${faults.size} differ")
        assertTrue("$ties", ties > 10_000)
        assertEquals("", faults.take(10).joinToString("\n"))
    }

    /** Android 9 wrote 999.5 million in Galician as "999.500.000 mill.", which is a million times more. */
    @Test
    fun aNumberBeforeAWordIsScaled() {
        // Android 12 has a word for it: "1000 M".
        if (api < 31) for ((digits, text) in listOf("" to "1.000.000.000", ".#" to "1.000.000.000", ".00" to "1.000.000.000,00", "@@@" to "1.000.000.000"))
            for (x in listOf(999996000.0, -999996000.0)) {
                val parts = checkNotNull(numberParts("gl", "compact-short $digits rounding-mode-half-up", x.toRawBits()))
                assertEquals(digits, (if (x < 0) "-" else "") + text, parts.joinToString("") { it.second })
            }
        val faults = ArrayList<String>()
        var checks = 0
        for (locale in locales) for (name in listOf("short", "long")) for (digits in listOf("", ".#", ".00", "@@@", "integer-width/+0000")) {
            val f = OlderNumberFormat(locale, NumberOptions.read("compact-$name $digits rounding-mode-half-up"), ::unitOf)
            for (whole in 4..21) for (d in listOf("9951", "99996", "999999999996", "1", "4567891")) {
                val x = BigDecimal(d).let { it.scaleByPowerOfTen(whole - it.precision()) }.toDouble()
                val parts = f.format(x)
                // Without the zeros that the option for the least whole digits puts in front.
                val shown = parts.types.indices.filter { parts.types[it] == "integer" }.joinToString("") { parts.texts[it] }
                    .codePoints().toArray().dropWhile { Character.digit(it, 10) == 0 }.size
                checks++
                val word = parts.types.indices.any { i -> parts.types[i] == "compact" && parts.texts[i].any(Character::isLetter) }
                if (word && shown >= whole) faults += "$locale $name $digits $x: ${show(parts)}"
            }
        }
        println("API $api, before a word: $checks numbers, ${faults.size} faults")
        assertEquals("", faults.take(10).joinToString("\n"))
    }

    private fun bareText(s: String) = s.filter { !Character.isSpaceChar(it) && Character.getType(it) != Character.FORMAT.toInt() }

    /**
     * From Chromium 159, without spaces and separators. `/` stands before a value that is a tie in that language: exactly
     * between two answers, and half goes up. Android 9's compact format does not know the rounding mode and gives 1.2만
     * for 12500. Percent and KRW give the same digits and words there. The others are the edges where rounding gives the next size, or no tie (2500만).
     */
    @Test
    fun aTieRoundsUpLikeInChromium() {
        val compact = listOf(
            12.5, 999.4, 999.5, 9999.4, 9999.5, 999499.0, 999950.0, 99995000.0, 99999999.0, 1150.0, 1250.0, 12500.0,
            125000.0, 1250000.0, 12500000.0, 25000000.0, 125000000.0, 1250000000.0,
        )
        val chromium = mapOf(
            "en-US" to "/13 999 /1K 10K 10K 999K 1M 100M 100M /1.2K /1.3K /13K 125K /1.3M /13M 25M 125M /1.3B",
            "ko-KR" to "/13 999 /1천 1만 1만 100만 100만 1억 1억 /1.2천 /1.3천 /1.3만 /13만 125만 1250만 2500만 /1.3억 /13억",
            "ja-JP" to "/13 999 /1000 9999 1万 100万 100万 1億 1億 1150 1250 /1.3万 /13万 125万 1250万 2500万 /1.3億 /13億",
            "zh-CN" to "/13 999 /1000 9999 1万 100万 100万 1亿 1亿 1150 1250 /1.3万 /13万 125万 1250万 2500万 /1.3亿 /13亿",
            "hi-IN" to "/13 999 /1हज़ार 10हज़ार 10हज़ार 10लाख 10लाख 10क॰ 10क॰ /1.2हज़ार /1.3हज़ार /13हज़ार /1.3लाख /13लाख /1.3क॰ 2.5क॰ /13क॰ /1.3अ॰",
        )
        val faults = ArrayList<String>()
        fun check(locale: String, skeleton: String, values: List<Double>, row: String, money: String = "", end: String = "") {
            val expected = row.split(' ')
            assertEquals(values.size, expected.size)
            for ((x, e) in values.zip(expected)) for (sign in listOf("", "-")) {
                val parts = checkNotNull(numberParts(locale, "$skeleton rounding-mode-half-up", (if (sign == "") x else -x).toRawBits()))
                val text = parts.filter { it.first != "literal" && it.first != "group" }.joinToString("") { it.second }
                    .replace('￦', '₩') // An older Android has the wide sign in Chinese.
                val right = sign + money + e.removePrefix("/") + end
                if (text != right) faults += "$locale [$skeleton] $sign$x: $text, not $right"
            }
        }
        for ((locale, row) in chromium) {
            check(locale, "compact-short", compact, row)
            check(locale, "currency/KRW compact-short", compact, row, money = "₩")
            check(locale, "percent scale/100 compact-short", compact.map { it / 100 }, row, end = "%")
            check(locale, "percent scale/100 precision-integer", listOf(0.005, 0.015, 0.125, 0.145, 1.005, 2.675, 12.345), "/1 /2 /13 /15 /101 /268 /1235", end = "%")
            check(locale, "percent scale/100 .#", listOf(0.0005, 0.0125, 0.1235, 1.0005), "/0.1 /1.3 /12.4 /100.1", end = "%")
            check(locale, ".###", listOf(0.0005, 1.0005, 1.2345, 2.6755), "/0.001 /1.001 /1.235 /2.676")
        }
        // With digit options of its own a compact number has other ties.
        val own = listOf(1250.0, 12500.0, 125000.0, 1250000.0, 12500000.0, 125000000.0, 1250000000.0)
        check("en-US", "compact-short .#", own, "/1.3K 12.5K 125K /1.3M 12.5M 125M /1.3B")
        check("ko-KR", "compact-short .#", own, "/1.3천 /1.3만 12.5만 125만 1250만 /1.3억 12.5억")
        check("ja-JP", "compact-short .#", own, "1250 /1.3万 12.5万 125万 1250万 /1.3億 12.5億")
        check("zh-CN", "compact-short .#", own, "1250 /1.3万 12.5万 125万 1250万 /1.3亿 12.5亿")
        check("hi-IN", "compact-short .#", own, "/1.3हज़ार 12.5हज़ार /1.3लाख 12.5लाख /1.3क॰ 12.5क॰ /1.3अ॰")
        println("API $api, ties: ${faults.size} faults")
        assertEquals("", faults.joinToString("\n"))
    }

    /** A Double has up to 17 digits. Each of them must be there in every locale, and nothing that is not a character. */
    @Test
    fun aNumberOfSixteenDigitsIsWhole() {
        val styles = listOf(
            "", "percent scale/100", "currency/KRW", "currency/KRW unit-width-iso-code", "currency/KRW unit-width-full-name",
            "measure-unit/length-kilometer unit-width-short", "measure-unit/duration-day unit-width-full-name",
        )
        val faults = LinkedHashMap<String, MutableList<String>>()
        var checks = 0
        for (locale in locales) for (style in styles) for (notation in listOf("", "scientific", "engineering", "compact-short", "compact-long")) for (sign in listOf("", "sign-always")) {
            if (sign != "" && notation != "") continue
            val digits = if (notation == "scientific" || notation == "engineering") ".00##################" else if (notation == "") "precision-integer" else ""
            val skeleton = "$style $notation $digits rounding-mode-half-up $sign"
            for (x in listOf(999999999999999.0, 1e15, 1e16, 9007199254740991.0, -9007199254740991.0)) {
                checks++
                val parts = numberParts(locale.toLanguageTag(), skeleton, x.toRawBits())
                val shown = parts.orEmpty().filter { it.first == "integer" || it.first == "fraction" }.joinToString("") { it.second }
                    .codePoints().toArray().joinToString("") { Character.digit(it, 10).toString() }
                val whole = BigDecimal.valueOf(Math.abs(x)).movePointRight(if ("percent" in style) 2 else 0)
                val fault = when {
                    parts == null -> "no answer"
                    parts.any { p -> p.second.any { Character.isISOControl(it) } } -> "a control character"
                    // A compact number shows the first digits, rounded.
                    "compact" in notation -> if (shown.isNotEmpty() && whole.precision() >= shown.trimEnd('0').length && !shown.contains("-1")) null else "digits $shown"
                    digits.startsWith(".00") -> if (shown.trimEnd('0') == whole.toBigInteger().toString().trimEnd('0')) null else "digits $shown"
                    else -> if (shown == whole.toBigInteger().toString()) null else "digits $shown"
                } ?: continue
                faults.getOrPut("$style $notation $sign") { ArrayList() } += "${locale.toLanguageTag()} $x: $fault ${parts?.joinToString("|") { "${it.first}:${visible(it.second)}" }}"
            }
        }
        println("API $api, 16 digits: $checks numbers, ${faults.values.sumOf { it.size }} faults")
        for ((k, v) in faults) println("  ${v.size} [$k] ${v.first()}")
        assertEquals("", faults.entries.joinToString("\n") { "${it.value.size} [${it.key}] ${it.value.first()}" })
    }

    /** What stands around an amount is cut by the place of its number. ICU's own parts, which cost ten times the bytes, must say the same. */
    @Test
    fun whatStandsAroundAnAmountIsWhatIcuSays() {
        val faults = ArrayList<String>()
        var checks = 0
        for (locale in locales) for (code in listOf("KRW", "USD", "EUR", "CHF", "CVE", "XXX")) for (percent in listOf(false, true)) {
            if (percent && code != "KRW") continue
            val f = (if (percent) NumberFormat.getPercentInstance(locale) else NumberFormat.getInstance(locale, NumberFormat.CURRENCYSTYLE)) as DecimalFormat
            if (!percent) f.currency = Currency.getInstance(code)
            val type = if (percent) "percentSign" else "currency"
            val expected = ArrayList<String>()
            val it = f.formatToCharacterIterator(1L)
            while (it.index < it.endIndex) {
                val field = it.attributes.keys
                val text = StringBuilder()
                val limit = it.runLimit
                while (it.index < limit) {
                    text.append(it.current())
                    it.next()
                }
                if (NumberFormat.Field.CURRENCY in field || NumberFormat.Field.PERCENT in field) expected += text.toString()
            }
            val around = OlderNumberFormat(locale, NumberOptions.read(if (percent) "percent scale/100" else "currency/$code")) { null }.unsigned(f)
            checks++
            val shown = around.types.indices.filter { around.types[it] == type }.map { around.texts[it] }
            // A sign can have a direction mark beside it, which is a literal.
            if (shown.map(::withoutMarks) != expected.map(::withoutMarks) || around.types.any { it !in listOf(type, "integer", "decimal", "fraction", "literal") }) faults += "$locale $code: ${show(around)}, not $expected"
        }
        println("API $api, around an amount: $checks checks, ${faults.size} differ")
        assertTrue("only $checks checks", checks > 3000)
        assertEquals("", faults.take(10).joinToString("\n"))
    }

    private fun withoutMarks(s: String) = s.filter { it !in "\u200e\u200f\u061c" }.trim { Character.isSpaceChar(it) }

    /** The sign of a bare number is put in front of it without a look at the pattern of the locale. */
    @Test
    fun everyLocalePutsTheSignOfABareNumberFirst() {
        val others = locales.filterNot { l -> (NumberFormat.getInstance(l) as DecimalFormat).toPattern().all { it in "#0@,." } }
        assertEquals(emptyList<ULocale>(), others)
    }

    /** An option that a formatter has already is not set again. For an amount ICU would then round a tie to the even digit. */
    @Test
    fun aTieOfAnAmountRoundsUp() {
        for ((skeleton, x, text) in listOf(
            Triple("currency/KRW precision-integer", 12.5, "₩13"), Triple("currency/USD .00", 0.125, "US$0.13"), Triple("currency/USD .00", 2.665, "US$2.67"),
            Triple("precision-integer", 12.5, "13"), Triple(".00", 0.125, "0.13"), Triple("percent scale/100 precision-integer", 0.125, "13%"),
        )) if (api < 31) assertEquals("$skeleton $x", text, OlderNumberFormat(ULocale.KOREA, NumberOptions.read("$skeleton rounding-mode-half-up"), ::unitOf).format(x).texts.joinToString(""))
    }
}
