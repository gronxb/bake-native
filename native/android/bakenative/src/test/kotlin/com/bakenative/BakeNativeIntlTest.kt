package com.bakenative

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class BakeNativeIntlTest {
    /** The field of a compact number is hidden there, so its word is found in the text. */
    @Test
    @Config(sdk = [28, 30])
    fun aCompactSuffixHasItsTypeBeforeItsFieldIsPublic() {
        assertEquals(listOf("integer" to "2", "compact" to "K"), format("en-US", "compact-short", 2000.0))
    }

    /**
     * NumberFormatter.forSkeleton is public from API 37 and hidden before. Robolectric would run it there, so this
     * sends a token that only forSkeleton knows.
     */
    @Test
    @Config(sdk = [28, 29, 34, 35])
    fun theFormatterFromASkeletonIsNotReachedBeforeItIsPublic() {
        assertEquals(listOf("integer" to "7"), format("en-US", "precision-integer", 7.0))
        assertThrows(IllegalStateException::class.java) { format("en-US", "precision-integer latin", 7.0) }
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
