package com.bakenative

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
class BakeNativeIntlTest {
    /** Robolectric does not enforce hidden APIs: a read of the hidden field shows as the type "compact". */
    @Test
    @Config(sdk = [30])
    fun compactSuffixIsALiteralBeforeItsFieldIsPublic() {
        assertEquals(listOf("integer" to "2", "literal" to "K"), format("en-US", "compact-short", 2000.0))
    }

    /**
     * NumberFormatter.forSkeleton is public from API 37 and hidden before. Robolectric would run it there, so this
     * looks at which formatter was made. Numbers37 makes one of android.icu.number.
     */
    @Test
    @Config(sdk = [28, 29, 34, 35])
    fun theFormatterFromASkeletonIsNotReachedBeforeItIsPublic() {
        assertEquals(listOf("integer" to "7"), format("en-US", "precision-integer", 7.0))
        val made = ReflectionHelpers.getField<Map<String, Any>>(BakeNativeIntl, "numberFormats").values
        assertEquals(setOf("com.bakenative.BakeNativeIntl\$Api29\$Formatter"), made.map { it.javaClass.name }.toSet())
    }

    private fun format(tag: String, skeleton: String, x: Double): List<Pair<String, String>> {
        val request = ByteArrayOutputStream()
        for (s in listOf(tag, skeleton)) {
            val bytes = s.toByteArray()
            request.write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(bytes.size).array())
            request.write(bytes)
        }
        request.write(ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putDouble(x).array())
        val answer = ByteBuffer.wrap(checkNotNull(BakeNativeIntl.numberFormat(request.toByteArray())))
            .order(ByteOrder.LITTLE_ENDIAN)
        fun str() = ByteArray(answer.int).also { answer.get(it) }.toString(Charsets.UTF_8)
        return buildList { while (answer.hasRemaining()) add(str() to str()) }
    }
}
