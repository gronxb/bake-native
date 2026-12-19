package com.bakenative.batch

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class DirectBatchTest {
    private val calls = mutableListOf<DecodedBatchOp>()
    private val decoder = BakeCommitBatchDecoder(RecordingBatchSink(calls))

    // One accessibility update with four IDs and spare capacity from a larger commit.
    private fun labels(vararg ids: Int): ByteBuffer {
        val bytes = ByteBuffer.allocateDirect(128).order(ByteOrder.nativeOrder())
        bytes.put(0, 17)
        bytes.putInt(4, 2)
        for (i in ids.indices) bytes.putInt(24 + 4 * i, ids[i])
        bytes.position(41)
        return bytes.order(ByteOrder.BIG_ENDIAN)
    }

    private fun last() = (calls.last() as DecodedBatchOp.SetA11y).a11y

    @Test
    fun nativeOrderAbsoluteReadsReuseExistingStringsAcrossBufferChanges() {
        val label = String(charArrayOf('a', '\u0000', 'b'))
        val first = labels(0, 1, 0, 1)
        decoder.decode(first, 1, 5, 0, 4, 0, arrayOf(label, ""))
        assertEquals(41, first.position())
        assertEquals(ByteOrder.nativeOrder(), first.order())
        decoder.decode(labels(2, 1, 0, 2), 1, 5, 0, 4, 2, arrayOf("new"))
        assertSame(label, last().testId)
        assertEquals("new", last().hint)
        decoder.decode(first, 1, 5, 0, 4, 3, null)
        assertSame(label, last().label)
        decoder.decode(labels(0, 0, 0, 0), 1, 5, 0, 4, 0, arrayOf("reset"))
        assertEquals("reset", last().testId)
        assertSame(label, (calls.first() as DecodedBatchOp.SetA11y).a11y.label)
        assertThrows(IllegalArgumentException::class.java) { decoder.decode(first, 1, 5, 0, 4, 1, null) }
    }

    @Test
    fun invalidEnvelopesNeverDispatchOrPublishAnEpoch() {
        val bytes = labels(0, 0, 0, 0)
        decoder.decode(bytes, 1, 5, 0, 4, 0, arrayOf("old"))
        calls.clear()
        fun reject(b: ByteBuffer = bytes, ints: Int = 5, base: Int = 0) {
            assertThrows(IllegalArgumentException::class.java) {
                decoder.decode(b, 1, ints, 0, 4, base, arrayOf("bad"))
            }
            assertTrue(calls.isEmpty())
        }
        reject(ByteBuffer.allocate(128))
        reject(ints = Int.MAX_VALUE)
        reject(ints = -1)
        reject(base = 2)
        reject(labels(0, 0, 0, -1))
        reject(labels(0, 0, 0, 1))
        reject(labels(0, 0, 0, 0).apply { limit(39) })
        reject(ints = 4)
        decoder.decode(bytes, 1, 5, 0, 4, 1, null)
        assertEquals("old", last().label)
    }

    @Test
    fun oversizedEpochIsUsableOnlyForItsOwnCommit() {
        val table = Array(4100) { it.toString() }
        val ops = ByteArray(1025) { 17 }
        val words = IntArray(ops.size * 5)
        val bytes = fixtureBuffer(ops, words, floatArrayOf(), table)
        decoder.decode(bytes, ops.size, words.size, 0, table.size, 0, table)
        assertEquals("4099", last().hint)
        assertThrows(IllegalArgumentException::class.java) {
            decoder.decode(labels(0, 1, 2, 3), 1, 5, 0, 4, table.size, null)
        }
    }

    @Test
    fun recordedTransformsOwnTheirValuesAfterReuse() {
        val bytes = fixtureBuffer(byteArrayOf(7), intArrayOf(2, 0), FloatArray(8), emptyArray())
        for (i in 1..2) {
            bytes.putFloat(12, i.toFloat())
            decoder.decode(bytes, 1, 2, 8, 0, 0, null)
        }
        assertEquals(listOf(1f, 2f), calls.map { (it as DecodedBatchOp.SetTransform).transform.a })
    }
}
