package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** What a number makes anew after the first one of its formatter. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberAllocationTest {
    private val api = RuntimeEnvironment.getApiLevel()
    private val bean = allocationCounter()

    /** The parts are read by position or from the digits. An AttributedCharacterIterator makes 8,000 to 18,000 bytes of maps and sets. */
    @Test
    fun aNumberMakesFewObjects() {
        val bytes = numberSkeletons.associateWith { skeleton ->
            val requests = List(100) { numberRequest("ko-KR", skeleton, (12345.0 + it * 98765).toRawBits()) }
            for (request in requests) BakeNativeIntl.numberFormat(request)
            val before = bean.currentThreadAllocatedBytes
            for (request in requests) BakeNativeIntl.numberFormat(request)
            (bean.currentThreadAllocatedBytes - before) / requests.size
        }
        for ((skeleton, n) in bytes) println("API $api: $n bytes for $skeleton")
        // Below API 31, a number that one formatter can write whole is still read through an AttributedCharacterIterator.
        val limited = if (api >= 31) bytes else bytes.filterKeys { "compact" in it || "sign-always" in it || "full-name" in it || "measure-unit" in it }
        val limit = if (api >= 31) 3_000 else 5_000
        assertEquals("above $limit bytes", emptyMap<String, Long>(), limited.filterValues { it > limit })
        assertTrue(bytes.values.all { it > 0 })
    }

    /** `format()` of a unit, a name or a compact number makes no parts, and no copy of ICU's symbols for the first one. */
    @Test
    fun theTextAloneMakesFewerObjects() {
        for (skeleton in numberSkeletons.filter { "measure-unit" in it || it.startsWith("compact") || "full-name" in it }) {
            fun bytes(textOnly: Double, first: Boolean): Long {
                val request = numberRequest("ko-KR", skeleton, 105000.0.toRawBits(), textOnly)
                val counts = LongArray(60) {
                    if (first) BakeNativeIntl.numberFormats.clear()
                    val before = bean.currentThreadAllocatedBytes
                    BakeNativeIntl.numberFormat(request)
                    bean.currentThreadAllocatedBytes - before
                }
                return counts.sorted()[30]
            }
            for (first in listOf(true, false)) {
                val text = bytes(1.0, first)
                val parts = bytes(0.0, first)
                println("API $api: ${if (first) "first" else "later"} number, $text bytes for the text and $parts for the parts of $skeleton")
                assertTrue("$skeleton, first $first: $text bytes, not below $parts", text < parts)
            }
        }
    }
}
