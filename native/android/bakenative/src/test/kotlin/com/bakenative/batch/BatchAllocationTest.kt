package com.bakenative.batch

import com.sun.management.ThreadMXBean
import java.lang.management.ManagementFactory
import org.junit.Assert.assertEquals
import org.junit.Test

class BatchAllocationTest {
    private val ops = byteArrayOf(5, 6, 7, 13, 17)
    private val ints = IntArray(2 + 19 + 2 + 3 + 5)
    private val floats = FloatArray(4 + 22 + 8 + 2)
    private val strings = arrayOf("label", "", "id", "")

    private val recorder = RecordingBatchSink(mutableListOf())
    private val registry = object : BakeViewRegistry, BakeViewMutations by recorder {
        override val lists = recorder
        var total = 0f
        var textWidth = 0f
        override fun setText(view: Long, runs: DecodedTextRuns) {
            check(runs.runs.size == 2 && runs.runs[1].weight == 700)
            textWidth = runs.runs[0].fontSize + runs.runs[1].fontSize
        }
        override fun commit(apply: () -> Unit) = apply()
        override fun setFrame(view: Long, x: Float, y: Float, w: Float, h: Float) { total += x }
        override fun setTransform(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) { total += transform.tx }
        override fun setVisual(view: Long, visual: DecodedVisual) { total += visual.opacity }
        override fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean) { total += y }
        override fun setA11y(view: Long, a11y: DecodedA11y) { total += a11y.label.length }
    }

    private val bean = ManagementFactory.getThreadMXBean() as ThreadMXBean
    private inline fun measure(commit: (Int) -> Unit): Long {
        repeat(10000) { commit(it) }
        registry.total = 0f
        val start = bean.currentThreadAllocatedBytes
        repeat(1000) { commit(it) }
        val bytes = bean.currentThreadAllocatedBytes - start
        assertEquals(504500f, registry.total, 0f)
        return bytes
    }

    // With four fresh lane arrays and the original decoder this workload allocated
    // 816 bytes/commit on HotSpot. Excludes JNI string creation and Android view work.
    @Test
    fun steadyStateAllocation() {
        val applier = BakeCommitBatchApplier(registry)
        val buffer = fixtureBuffer(ops, ints, floats, strings)
        applier.flushCommitBatch(buffer, ops.size, ints.size, floats.size, strings.size, 0, strings)
        val bytes = measure {
            buffer.putFloat(8 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, ops.size, ints.size, floats.size, strings.size, strings.size, null)
        }
        println("bytes per commit = ${bytes / 1000.0}")
        assertEquals(0L, bytes)
    }

    @Test
    fun warmedMixedTextBatchReusesBothRunRecords() {
        val applier = BakeCommitBatchApplier(registry)
        val tags = byteArrayOf(5, 8)
        val words = intArrayOf(2, 0, 2, 0, 2, 0, 0, 0, 0, 0, -1, 400, 0, 0, -65536, 700, 1, 1)
        val values = FloatArray(14).apply { this[8] = 12f; this[11] = 18f }
        val names = arrayOf("Hello ", "", "bold", "serif")
        val buffer = fixtureBuffer(tags, words, values, names)
        applier.flushCommitBatch(buffer, tags.size, words.size, values.size, names.size, 0, names)
        val bytes = measure {
            buffer.putFloat(4 + words.size * 4, it.toFloat() + 5f)
            applier.flushCommitBatch(buffer, tags.size, words.size, values.size, names.size, names.size, null)
        }
        assertEquals(30f, registry.textWidth, 0f)
        assertEquals(0L, bytes)
    }
}
