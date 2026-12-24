package com.bakenative

import android.icu.text.NumberFormat
import android.icu.util.ULocale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** `format()` asks for the text alone and `formatToParts()` for the parts. The text must be the parts put together. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberTextTest {
    private val api = RuntimeEnvironment.getApiLevel()
    private val values = listOf(
        0.0, -0.0, 1.0, 2.0, -5.0, 0.5, 0.123, 1.996, 12.5, 999.5, 1234.5, -12345.678, 105000.0, 996000.0, 2085000.0, 98765432.1,
        999500000.0, 1e15, 1e21, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY,
    )

    @Test
    fun theLastFieldAsksForTheTextAlone() {
        val skeleton = "measure-unit/length-kilometer unit-width-short .### rounding-mode-half-up"
        val bits = 1234.0.toRawBits()
        val parts = listOf("integer" to "1", "group" to ",", "integer" to "234", "literal" to " ", "unit" to "km")
        assertEquals("a Hermes without the field", parts, numberParts("en-US", skeleton, bits))
        assertEquals("formatToParts()", parts, numberParts("en-US", skeleton, bits, 0.0))
        assertEquals("format()", listOf("literal" to "1,234 km"), numberParts("en-US", skeleton, bits, 1.0))
    }

    /** Every option of chromium.tsv, in locales whose numbers stand in different places, and with digits that Java does not know. */
    @Test
    fun everyOptionHasTheTextOfItsParts() {
        val skeletons = numberTable("chromium.tsv").map { it[3] }.distinct()
        val locales = listOf("en-US", "ko-KR", "de-DE", "de-AT", "hi-IN", "ar-EG", "fa-IR", "he-IL", "gl-ES", "tr-TR", "en-DK", "zh-CN-u-nu-hanidec", "ff-Adlm")
        compare("options", locales, skeletons, values)
    }

    /** Each way to write a number, in every locale. The names have the separators of the currency, which can differ. */
    @Test
    fun everyLocaleHasTheTextOfItsParts() {
        val locales = NumberFormat.getAvailableLocales().map { ULocale.forLocale(it).toLanguageTag() }.distinct()
        assertTrue("only ${locales.size} locales", locales.size > 500)
        val names = listOf("EUR", "CVE").map { "currency/$it unit-width-full-name .00 rounding-mode-half-up" }
        compare("locales", locales, numberSkeletons + names, listOf(0.0, 1.0, 1234.5, -1234.5, 105000.0, 2085000.0, 999500000.0))
    }

    private fun compare(name: String, locales: List<String>, skeletons: List<String>, values: List<Double>) {
        val faults = ArrayList<String>()
        var numbers = 0
        for (locale in locales) for (skeleton in skeletons) for (x in values) {
            // The first number of a formatter reads what the later ones keep, so each side has a formatter of its own.
            BakeNativeIntl.numberFormats.clear()
            val text = numberParts(locale, skeleton, x.toRawBits(), 1.0)
            val again = numberParts(locale, skeleton, x.toRawBits(), 1.0)
            BakeNativeIntl.numberFormats.clear()
            val parts = numberParts(locale, skeleton, x.toRawBits(), 0.0)
            val after = numberParts(locale, skeleton, x.toRawBits(), 1.0)
            numbers++
            val expected = parts?.let { all -> listOf("literal" to all.joinToString("") { it.second }) }
            if (text != expected || again != expected || after != expected) faults += "$locale [$skeleton] $x: $text, then $again, after the parts $after, not $expected"
        }
        println("API $api, text alone, $name: ${locales.size} locales, $numbers numbers, ${faults.size} differ")
        assertEquals("", faults.take(10).joinToString("\n"))
    }
}
