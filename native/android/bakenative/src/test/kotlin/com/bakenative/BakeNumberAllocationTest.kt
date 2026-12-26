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
}
