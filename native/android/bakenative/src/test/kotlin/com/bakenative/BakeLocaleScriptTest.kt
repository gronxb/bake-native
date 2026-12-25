package com.bakenative

import android.icu.util.ULocale
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Hermes adds "zh-TW" to Android's list of locales, which has only "zh-Hant-TW" (tools/build-hermes/intl/bake_intl_locales.h).
 * The short name must then give what the name with the script of CLDR's likely subtags gives: numbers, dates and order.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeLocaleScriptTest {
    private val scripted = Regex("([a-z]{2,3})-([A-Z][a-z]{3})-(\\w+)")
    private val names = strings(BakeNativeIntl.locales(ByteArray(0)))[1].lines()

    private fun request(fields: List<String>, x: Double? = null): ByteArray {
        val bytes = fields.map { it.toByteArray() }
        val request = ByteBuffer.allocate(bytes.sumOf { it.size + 4 } + 8).order(ByteOrder.LITTLE_ENDIAN)
        for (b in bytes) request.putInt(b.size).put(b)
        if (x != null) request.putDouble(x)
        return request.array().copyOf(request.position())
    }

    private fun strings(answer: ByteArray?): List<String> {
        val b = ByteBuffer.wrap(checkNotNull(answer)).order(ByteOrder.LITTLE_ENDIAN)
        return buildList { while (b.hasRemaining()) add(ByteArray(b.int).also { b.get(it) }.toString(Charsets.UTF_8)) }
    }

    private fun date(tag: String, skeleton: String, style: String): String {
        val pattern = strings(BakeNativeIntl.datePattern(request(listOf(tag, skeleton, style, "", "")))).single()
        return strings(BakeNativeIntl.dateFormat(request(listOf(tag, "UTC", pattern), 1767596700000.0))).filterIndexed { i, _ -> i % 2 == 1 }.joinToString("")
    }

    private val words = listOf("一", "丁", "阿", "八", "龜", "中", "б", "а", "ђ", "д", "z", "a", "ਅ", "ا", "ب")

    private fun answers(tag: String): Map<String, String> {
        val order = Comparator<String> { x, y ->
            ByteBuffer.wrap(BakeNativeIntl.collate(request(listOf(tag, "variant", "false", x, y)))!!).order(ByteOrder.LITTLE_ENDIAN).double.toInt()
        }
        return numberSkeletons.associateWith { s -> numberParts(tag, s, 12345678.0.toRawBits()).toString() } + mapOf(
            "date" to date(tag, "", "full"),
            "weekday" to date(tag, "MMMEd", ""),
            "settings" to strings(BakeNativeIntl.localeInfo(request(listOf(tag)))).toString(),
            "order" to words.sortedWith(order).joinToString(""),
        )
    }

    @Test
    fun aLanguageWithItsRegionHasTheScriptOfTheLikelySubtags() {
        val short = names.mapNotNull { scripted.matchEntire(it) }.map { "${it.groupValues[1]}-${it.groupValues[3]}" }.distinct() - names.toSet()
        assertTrue("$short", short.containsAll(listOf("zh-CN", "zh-TW", "zh-HK", "sr-RS", "uz-UZ", "uz-AF", "az-AZ", "pa-IN", "pa-PK")))
        val faults = ArrayList<String>()
        for (tag in short) {
            val likely = ULocale.addLikelySubtags(ULocale.forLanguageTag(tag)).toLanguageTag()
            if (likely !in names) { faults.add("$tag: $likely is not in the list"); continue }
            val wanted = answers(likely)
            for ((name, shown) in answers(tag)) if (shown != wanted[name]) faults.add("$tag, $name: $shown, not ${wanted[name]} of $likely")
        }
        println("API ${RuntimeEnvironment.getApiLevel()}: ${short.size} names without a script, ${faults.size} faults: ${short.joinToString(" ")}")
        assertEquals("", faults.joinToString("\n"))
    }

    @Test
    fun taiwanAndHongKongHaveTraditionalCharactersAndSerbiaCyrillic() {
        fun compact(tag: String) = numberParts(tag, "compact-short rounding-mode-half-up", 12345678.0.toRawBits())!!.joinToString("") { it.second }
        assertEquals("1235萬", compact("zh-TW"))
        assertEquals("1235万", compact("zh-CN"))
        assertEquals("週一", date("zh-TW", "E", ""))
        assertEquals("週一", date("zh-HK", "E", ""))
        assertEquals("周一", date("zh-CN", "E", ""))
        assertEquals("понедељак", date("sr-RS", "EEEE", ""))
        assertEquals("ponedeljak", date("sr-ME", "EEEE", ""))
    }
}
