package com.bakenative

import android.icu.text.NumberFormat
import android.icu.text.NumberingSystem
import android.icu.util.Currency
import android.icu.util.ULocale
import java.math.BigDecimal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** OlderNumberFormat finds the number in ICU's text, so it must know every digit and must not take digits of a name for it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberDigitsTest {
    private val api = RuntimeEnvironment.getApiLevel()
    private val rounding = "rounding-mode-half-up"
    private val forms = listOf(
        ".### $rounding sign-always", "currency/KRW precision-integer $rounding sign-always", "currency/EUR .00 $rounding sign-always",
        "currency/KRW compact-short $rounding", "currency/EUR compact-short $rounding", "scientific .### $rounding",
        "measure-unit/length-kilometer unit-width-short .### $rounding",
        "currency/KRW unit-width-full-name precision-integer $rounding", "currency/EUR unit-width-full-name .00 $rounding",
    )

    private fun show(parts: List<Pair<String, String>>?) = parts?.joinToString("|") { "${it.first}:${it.second}" } ?: "no answer"

    private fun check(faults: List<String>) = assertEquals("", if (faults.isEmpty()) "" else "${faults.size} faults: ${faults.take(5).joinToString("\n")}")

    /**
     * Only the digits differ from the same number in "0" to "9". Java takes those of `hanidec` for letters. Roman numerals
     * and the like are not ten digits: Chromium 159 shows the locale's own digits for each of them.
     */
    @Test
    fun everyNumberingSystemHasTheSameNumber() {
        val systems = NumberingSystem.getAvailableNames().map(NumberingSystem::getInstanceByName)
        assertTrue("only ${systems.size} systems", systems.size > 70 && systems.any { it.name == "hanidec" } && systems.any { it.name == "roman" })
        val types = setOf("integer", "fraction", "exponentInteger")
        val faults = ArrayList<String>()
        for (system in systems) {
            for (language in listOf("en", "zh", "ko", "ar-EG")) for (form in forms) for (x in listOf(1234567.5, -1234.56, 0.05)) {
                val own = if (language == "ar-EG") "٠١٢٣٤٥٦٧٨٩" else "0123456789"
                val digits = (if (system.isAlgorithmic) own else system.description).codePoints().toArray()
                assertEquals(system.name, 10, digits.size)
                val latin = checkNotNull(numberParts("$language-u-nu-latn", form, x.toRawBits()))
                val expected = latin.filter { it.first in types }.map { (type, text) -> type to text.map { String(Character.toChars(digits[it - '0'])) }.joinToString("") }
                val shown = numberParts("$language-u-nu-${system.name}", form, x.toRawBits())
                if (shown?.filter { it.first in types } != expected) faults += "$language ${system.name} [$form] $x: ${show(shown)}, not ${show(latin)}"
            }
        }
        check(faults)
    }

    /** No sign and no direction mark lands in the digits, in any locale with any ten digits. */
    @Test
    fun theDigitsAreNothingButDigits() {
        val faults = ArrayList<String>()
        val systems = NumberingSystem.getAvailableNames().map(NumberingSystem::getInstanceByName).filter { !it.isAlgorithmic }
        val locales = ULocale.getAvailableLocales()
        val types = setOf("integer", "fraction")
        var numbers = 0
        for (system in systems) {
            val digits = system.description.codePoints().toArray()
            fun own(text: String) = text.map { String(Character.toChars(digits[it - '0'])) }.joinToString("")
            for (locale in locales) {
                val tag = locale.setKeywordValue("numbers", system.name).toLanguageTag()
                for ((x, integer, fraction) in listOf(Triple(-1234567.5, "1234567", "5"), Triple(0.05, "0", "05"))) {
                    numbers++
                    val shown = numberParts(tag, ".### $rounding sign-always", x.toRawBits())
                    val read = types.map { type -> shown?.filter { it.first == type }?.joinToString("") { it.second } }
                    if (read != listOf(own(integer), own(fraction))) faults += "$tag $x: ${show(shown)}"
                }
            }
            emptyIcuCaches()
        }
        println("API $api: $numbers numbers in ${locales.size} locales and ${systems.size} systems, ${faults.size} faults")
        assertTrue("only $numbers numbers", numbers > 70_000)
        check(faults)
    }

    /** "1,00 bolivianische Bolivianos (1863–1963)": the years belong to the name. */
    @Test
    fun digitsInTheNameOfACurrencyBelongToTheName() {
        val faults = ArrayList<String>()
        var years = 0
        var spaces = 0
        for (language in listOf("en", "de", "ko", "zh", "ja", "fr", "ar-u-nu-arab")) {
            val locale = ULocale.forLanguageTag(language)
            for (currency in Currency.getAvailableCurrencies()) {
                if (currency.getName(locale, Currency.LONG_NAME, null).none(Char::isDigit)) continue
                years++
                for (x in listOf(1.0, 1234.5)) {
                    val f = NumberFormat.getInstance(locale, NumberFormat.PLURALCURRENCYSTYLE)
                    f.currency = currency
                    f.minimumFractionDigits = 2
                    f.maximumFractionDigits = 2
                    f.roundingMode = BigDecimal.ROUND_HALF_UP
                    val text = f.format(x)
                    val shown = numberParts(language, "currency/${currency.currencyCode} unit-width-full-name .00 $rounding", x.toRawBits())
                    val name = shown?.singleOrNull { it.first == "currency" }?.second
                    // In simplified Chinese and Japanese, Chromium 159 and Android's NumberFormatter (API 31) write no space before a name.
                    val at = if (name == null || api < 31 || (language != "zh" && language != "ja")) 0 else text.indexOf(name) - 1
                    val expected = if (at > 0 && text[at] == '\u00a0') text.removeRange(at, at + 1).also { spaces++ } else text
                    if (name == null || shown.joinToString("") { it.second } != expected)
                        faults += "$language ${currency.currencyCode} $x: ${show(shown)}, not $expected"
                }
            }
        }
        println("API $api: $years names with a digit, ${faults.size} faults, $spaces without the space before a Chinese or Japanese name")
        assertTrue("only $years names have a digit", years > 100)
        check(faults)
    }
}
