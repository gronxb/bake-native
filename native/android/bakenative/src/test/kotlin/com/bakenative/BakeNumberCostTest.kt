package com.bakenative

import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** What a number makes anew after the first one of its formatter. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberCostTest {
    private val api = RuntimeEnvironment.getApiLevel()

    private val skeletons = listOf(
        ".### rounding-mode-half-up",
        ".### rounding-mode-half-up sign-always",
        "percent scale/100 precision-integer rounding-mode-half-up",
        "currency/KRW precision-integer rounding-mode-half-up",
        "currency/KRW unit-width-full-name precision-integer rounding-mode-half-up",
        "currency/KRW compact-short rounding-mode-half-up",
        "compact-short rounding-mode-half-up",
        "measure-unit/length-kilometer unit-width-short .### rounding-mode-half-up",
    )

    @Test
    fun theFormatterIsKept() {
        for (skeleton in skeletons) {
            BakeNativeIntl.numberFormats.clear()
            number(skeleton, 1)
            val first = BakeNativeIntl.numberFormats.values.single()
            number(skeleton, 2)
            assertSame(skeleton, first, BakeNativeIntl.numberFormats.values.single())
        }
    }

    /** A unit's number needs a formatter of the older classes for each number of fraction digits, up to hundreds of them. */
    @Test
    fun fewFormattersOfAUnitAreKept() {
        val unit = MeasureUnit.KILOMETER
        val older = OlderNumberFormat(ULocale.US, NumberOptions.read("measure-unit/length-kilometer unit-width-short @## rounding-mode-half-up")) { unit }
        for (zeros in 0..60) {
            val parts = older.format("0.${"0".repeat(zeros)}1".toDouble())
            assertEquals(listOf("integer:0", "decimal:.", "fraction:${"0".repeat(zeros)}1", "literal: ", "unit:km"), parts.types.zip(parts.texts) { t, s -> "$t:$s" })
        }
        assertEquals(8, older.names.size)
    }

    /** The parts are read by position or from the digits. An AttributedCharacterIterator makes 8,000 to 18,000 bytes of maps and sets. */
    @Test
    fun aNumberMakesFewObjects() {
        val bytes = skeletons.associateWith { skeleton ->
            val requests = List(100) { numberRequest("ko-KR", skeleton, (12345.0 + it * 98765).toRawBits()) }
            for (request in requests) BakeNativeIntl.numberFormat(request)
            val before = allocated()
            for (request in requests) BakeNativeIntl.numberFormat(request)
            (allocated() - before) / requests.size
        }
        for ((skeleton, n) in bytes) println("API $api: $n bytes for $skeleton")
        // Below API 31, a number that one formatter can write whole is still read through an AttributedCharacterIterator.
        val limited = if (api >= 31) bytes else bytes.filterKeys { "compact" in it || "sign-always" in it || "full-name" in it || "measure-unit" in it }
        val limit = if (api >= 31) 3_000 else 5_000
        assertEquals("above $limit bytes", emptyMap<String, Long>(), limited.filterValues { it > limit })
        assertTrue(bytes.values.all { it > 0 })
    }

    private fun number(skeleton: String, i: Int) =
        checkNotNull(numberParts("ko-KR", skeleton, (12345.0 + i * 98765).toRawBits()))

    /** The JVM's own count for this thread. Android's class path does not have its interface. */
    private fun allocated(): Long {
        val threads = Class.forName("java.lang.management.ManagementFactory").getMethod("getThreadMXBean").invoke(null)
        return Class.forName("com.sun.management.ThreadMXBean").getMethod("getThreadAllocatedBytes", Long::class.javaPrimitiveType)
            .invoke(threads, Thread.currentThread().id) as Long
    }
}
