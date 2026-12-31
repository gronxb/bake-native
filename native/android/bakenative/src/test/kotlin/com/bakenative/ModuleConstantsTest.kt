package com.bakenative

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ModuleConstantsTest {
    @Test
    fun aCopyHasTheKindsOrderAndValuesThatJavaScriptSaw() {
        val shop = linkedMapOf(
            "yes" to true, "int" to 1, "long" to 9_007_199_254_740_993L, "half" to 0.5f, "none" to null, "text" to "a",
            "array" to arrayOf("b", null), "map" to mapOf(2 to listOf(3.5)), "big" to 7.toBigDecimal(), "other" to StringBuilder("c"),
        )
        val want = linkedMapOf(
            "yes" to true, "int" to 1, "long" to 9_007_199_254_740_993L, "half" to 0.5f, "none" to null, "text" to "a",
            "array" to listOf("b", null), "map" to mapOf("2" to listOf(3.5)), "big" to 7.0, "other" to "c",
        )
        val copy = constantCopies(shop)
        assertEquals(want, copy)
        assertEquals(want.keys.toList(), copy.keys.toList())
    }

    @Test
    fun aKeyThatIsNullIsLeftOutAndBytesStayBytes() {
        val bytes = byteArrayOf(1, 2)
        val copy = constantCopies(mapOf(null to 1, "bytes" to bytes))
        bytes[0] = 9
        assertEquals(setOf("bytes"), copy.keys)
        assertArrayEquals(byteArrayOf(1, 2), copy["bytes"] as ByteArray)
    }

    /** JNI stops at the same depth. */
    @Test
    fun aListThatHoldsItselfEnds() {
        val list = ArrayList<Any?>()
        list.add(list)
        var level: Any? = constantCopies(mapOf("list" to list))["list"]
        var depth = 0
        while (level is List<*>) {
            level = level.single()
            depth++
        }
        assertNull(level)
        assertEquals(31, depth)
    }
}
