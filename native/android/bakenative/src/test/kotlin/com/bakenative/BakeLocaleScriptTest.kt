package com.bakenative

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Hermes adds "zh-TW" to Android's list of locales, which has only "zh-Hant-TW". It opens ICU with
 * that one; for a name with several scripts, like "zh-HK", it asks Android for the likely one
 * (tools/build-hermes/intl/bake_intl_locales.h). This is what Android answers for each, and what ICU gives for it.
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

    private fun likely(tag: String) = strings(BakeNativeIntl.locales(request(listOf(tag)))).single()

    /** The names Hermes adds: those of the list without their script, when the list does not have them. */
    private val added = names.mapNotNull { scripted.matchEntire(it) }.map { "${it.groupValues[1]}-${it.groupValues[3]}" }.distinct() - names.toSet()

    @Test
    fun theLikelyNameIsOneThatAndroidLists() {
        assertTrue("$added", added.containsAll(listOf("zh-CN", "zh-TW", "zh-HK", "sr-RS", "uz-UZ", "uz-AF", "az-AZ", "pa-IN", "pa-PK")))
        val expected = mapOf(
            "zh-TW" to "zh-Hant-TW", "zh-HK" to "zh-Hant-HK", "zh-CN" to "zh-Hans-CN", "sr-RS" to "sr-Cyrl-RS", "sr-ME" to "sr-Latn-ME",
            "uz-AF" to "uz-Arab-AF", "pa-PK" to "pa-Arab-PK",
        )
        assertEquals(expected, expected.mapValues { likely(it.key) })
        for (tag in added) assertEquals(tag, likely(tag).replace(Regex("-[A-Z][a-z]{3}-"), "-"))
        // Android 13 calls sd-Arab-IN likely and lists only sd-Deva-IN. Hermes then takes the one that is there.
        val missing = added.filter { likely(it) !in names }
        assertEquals(if (RuntimeEnvironment.getApiLevel() == 33) listOf("sd-IN") else emptyList<String>(), missing)
    }

    /** Why the short name alone is not enough: with it, ICU orders zh-TW like zh on every version. */
    @Test
    fun theOrderOfAnAddedNameNeedsItsScript() {
        val order = answers("zh-Hant-TW").getValue("order")
        assertEquals("一丁八中阿龜", order.take(6))
        assertEquals(order, answers(likely("zh-TW")).getValue("order"))
        assertNotEquals(order, answers("zh-TW").getValue("order"))
    }

    @Test
    fun taiwanAndHongKongHaveTraditionalCharactersAndSerbiaCyrillic() {
        fun compact(tag: String) = numberParts(likely(tag), "compact-short rounding-mode-half-up", 12345678.0.toRawBits())!!.joinToString("") { it.second }
        fun weekday(tag: String) = date(likely(tag), "E", "")
        assertEquals("1235萬", compact("zh-TW"))
        assertEquals("1235万", compact("zh-CN"))
        assertEquals("週一", weekday("zh-TW"))
        assertEquals("週一", weekday("zh-HK"))
        assertEquals("周一", weekday("zh-CN"))
        assertEquals("понедељак", date(likely("sr-RS"), "EEEE", ""))
        assertEquals("ponedeljak", date(likely("sr-ME"), "EEEE", ""))
    }
}
