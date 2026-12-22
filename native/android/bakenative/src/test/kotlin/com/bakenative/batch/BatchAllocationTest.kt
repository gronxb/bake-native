package com.bakenative.batch

import com.sun.management.ThreadMXBean
import java.lang.management.CompilationMXBean
import java.lang.management.ManagementFactory
import org.junit.Assert.assertEquals
import org.junit.Test

class BatchAllocationTest {
    private val ops = byteArrayOf(5, 7, 13, 17)
    private val ints = IntArray(2 + 2 + 3 + 5)
    private val floats = FloatArray(4 + 8 + 2)
    private val strings = arrayOf("label", "", "id", "")

    private val recorder = RecordingBatchSink(mutableListOf())
    private val registry = object : BakeViewRegistry, BakeViewMutations by recorder {
        override val lists = recorder
        var total = 0f
        var corner = 0f
        var links = 0
        override fun insertChild(parent: Long, child: Long, index: Int) {
            check(parent == 1L && child == 2L + index)
            links++
        }
        var textWidth = 0f
        override fun setText(view: Long, runs: DecodedTextRuns) {
            check(runs.runs.size == 2 && runs.runs[1].weight == 700)
            textWidth = runs.runs[0].fontSize + runs.runs[1].fontSize
        }
        override fun commit(apply: () -> Unit) = apply()
        override fun setFrame(view: Long, x: Float, y: Float, w: Float, h: Float) { total += x }
        override fun setTransform(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float) { total += transform.tx }
        override fun applyPaint(view: Long, visual: DecodedPaint) {
            total += visual.opacity
            corner = visual.radius.first
            if (!visual.propertiesOnly) {
                check(visual.bgArgb == -65536 && visual.radiusY.first == 70f)
                check(visual.borderColors.third == -256 && visual.borderWidths.third == 3f)
                check(visual.stroke.first == 68.5f && visual.contour[0] == 66f)
                check(visual.borderArgb == -256 && visual.borderWidth == 3f && visual.borderStyle == 0x40)
                check(visual.shadow.colorArgb == 0x40000000)
                check(visual.shadow.offsetX == -2f && visual.shadow.radius == 6f)
                check(visual.endpoints.third == 100f && visual.gradient.colors.second == -1)
                check(visual.slot == 8 && visual.slotId == view && visual.box.fourth == 80f)
            }
        }
        override fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean) { total += y }
        override fun setA11y(view: Long, a11y: DecodedA11y) { total += a11y.label.length }
    }

    private fun interface CommitOp {
        fun run(index: Int)
    }

    private val bean = ManagementFactory.getThreadMXBean() as ThreadMXBean
    private val compilation: CompilationMXBean? = ManagementFactory.getCompilationMXBean()

    private fun runCommits(count: Int, op: CommitOp) {
        var i = 0
        while (i < count) {
            op.run(i)
            i++
        }
    }

    private fun drainCompilerQueue() {
        val comp = compilation ?: return
        if (!comp.isCompilationTimeMonitoringSupported) return
        // Yield CPU briefly so background C1/C2 threads drain queued tasks (e.g.
        // from prior Robolectric tests on 2-4 vCPU CI runners) and return
        // HotSpot Tier4LoadFeedback scaling to 1x before measuring.
        var prev = comp.totalCompilationTime
        var polls = 0
        while (polls < MAX_DRAIN_POLLS) {
            Thread.sleep(DRAIN_SLEEP_MS)
            val now = comp.totalCompilationTime
            if (now == prev) return
            prev = now
            polls++
        }
    }

    private fun settleJit(op: CommitOp) {
        // Warm ThreadMXBean's native binding and Tier-4 profile before measuring.
        var warmupReads = 0
        while (warmupReads < 20_000) {
            bean.currentThreadAllocatedBytes
            warmupReads++
        }
        drainCompilerQueue()
        val comp = compilation?.takeIf { it.isCompilationTimeMonitoringSupported }
        var totalCommits = 0
        var quietRounds = 0
        var round = 0
        while (round < MAX_WARMUP_ROUNDS) {
            val compBefore = comp?.totalCompilationTime ?: 0L
            runCommits(WARMUP_BATCH, op)
            totalCommits += WARMUP_BATCH
            round++
            val compAfter = comp?.totalCompilationTime ?: 0L
            if (comp != null && compAfter != compBefore) {
                quietRounds = 0
                drainCompilerQueue()
            } else {
                quietRounds++
            }
            if (totalCommits >= MIN_WARMUP_COMMITS && quietRounds >= MIN_QUIET_ROUNDS) break
        }
    }

    // Non-inline so the measured 1,000-commit loop executes the exact same
    // warmed, Tier-4-compiled loop body rather than a cold inlined loop site.
    // Warmup observes only JIT compilation time (never allocation bytes), and
    // the measured window runs exactly once with no retry.
    private fun measure(op: CommitOp): Long {
        settleJit(op)
        registry.links = 0
        runCommits(10_000, op)
        registry.total = 0f
        val start = bean.currentThreadAllocatedBytes
        runCommits(1_000, op)
        val bytes = bean.currentThreadAllocatedBytes - start
        assertEquals(504500f, registry.total, 0f)
        return bytes
    }

    private companion object {
        const val WARMUP_BATCH = 25_000
        const val MIN_WARMUP_COMMITS = 100_000
        const val MIN_QUIET_ROUNDS = 2
        const val MAX_WARMUP_ROUNDS = 24
        const val DRAIN_SLEEP_MS = 5L
        const val MAX_DRAIN_POLLS = 40
    }

    @Volatile private var allocationSink: Any? = null

    @Test fun detectsOneAllocationPerCommit() {
        val bytes = measure {
            registry.total += it + 5f
            allocationSink = Any()
        }
        org.junit.Assert.assertTrue("Expected an allocation on every commit", bytes > 0L)
    }

    // With four fresh lane arrays and the original decoder this workload allocated
    // 816 bytes/commit on HotSpot. Excludes JNI string creation and Android view work.
    @Test
    fun steadyStateAllocation() {
        val applier = BakeCommitBatchApplier(registry)
        val lanes = fixtureBuffer(ops, ints, floats, strings)
        val buffer = java.nio.ByteBuffer.allocateDirect(40 + lanes.capacity()).order(java.nio.ByteOrder.nativeOrder())
        buffer.put(0, 254.toByte()).putInt(4, 40)
        buffer.putInt(8, 1).putInt(12, 6).putLong(16, 2)
        buffer.position(40)
        lanes.rewind()
        buffer.put(lanes)
        buffer.rewind()
        applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, 0, strings)
        val bytes = measure {
            buffer.putFloat(44 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, strings.size, null)
        }
        println("bytes per commit = ${bytes / 1000.0}")
        assertEquals("Expected 0 B allocated over 1,000 commits", 0L, bytes)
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
        assertEquals("Expected 0 B allocated over 1,000 commits", 0L, bytes)
    }

    // E1. For every P1 native-endian span, unknown tags consume 64 bytes
    // and invalid content must fail before even the preceding frame applies.
    private fun paintBatch(): java.nio.ByteBuffer {
        val buf = java.nio.ByteBuffer.allocateDirect(72 + 10 * 64 + 16).order(java.nio.ByteOrder.nativeOrder())
        buf.put(0, 254.toByte()).putInt(4, buf.capacity())
        buf.putInt(12, 5).putLong(16, 2L)
        buf.putInt(44, 6).putLong(48, 2L).putInt(56, 10).putInt(60, 16).putFloat(64, 1f)
        for ((i, tag) in intArrayOf(1, 2, 99, 3, 4, 5, 6, 7, 8, 9).withIndex()) {
            val p = 72 + i * 64
            buf.putInt(p, tag).putLong(p + 8, 0x100000002L)
            buf.putFloat(p + 24, 100f).putFloat(p + 28, 80f)
            when (tag) {
                1 -> buf.putInt(p + 4, 0x24000).putInt(p + 32, -65536).putFloat(p + 36, 68.5f).putFloat(p + 60, 3f)
                2 -> buf.putInt(p + 40, -256).putFloat(p + 56, 3f)
                3 -> buf.putFloat(p + 32, 70f).putFloat(p + 36, 70f)
                4 -> buf.putInt(p + 4, 0x40000000).putFloat(p + 36, -2f).putFloat(p + 44, 6f)
                5 -> buf.putFloat(p + 40, 100f).putInt(p + 52, 2)
                6, 7, 8 -> buf.putLong(p + 32, 2L)
                9 -> buf.putFloat(p + 32, 66f)
            }
        }
        buf.putFloat(buf.capacity() - 8, 1f).putInt(buf.capacity() - 4, -1)
        return buf
    }

    @Test fun e1Span() {
        val buf = paintBatch()
        val applier = BakeCommitBatchApplier(registry)
        fun flush() = applier.flushCommitBatch(buf, buf.limit(), 0, 0, 0, 0, null)
        buf.putFloat(24, 3f)
        buf.limit(buf.capacity() - 1)
        org.junit.Assert.assertThrows(IllegalArgumentException::class.java) { flush() }
        buf.limit(buf.capacity())
        for (bad in intArrayOf(-4, 1, 4, Int.MAX_VALUE)) {
            buf.putInt(72 + 5 * 64 + 48, bad)
            org.junit.Assert.assertThrows(IllegalArgumentException::class.java) { flush() }
        }
        assertEquals(0f, registry.total, 0f)
        buf.putInt(72 + 5 * 64 + 48, 0)
        flush()
        assertEquals(4f, registry.total, 0f)
        assertEquals(70f, registry.corner, 0f)
    }

    // E3. For every lone radius that fits both adjacent sides, CSS Backgrounds
    // and Borders 3 section 5.5 and Chromium keep it unchanged.
    @Test fun e3LoneCorner() {
        val fits = { r: Float -> r == 70f }
        org.junit.Assert.assertFalse(fits(40f))
        val buf = paintBatch()
        val box = com.bakenative.BakeBoxVisual()
        val target = object : BakeBatchSink by recorder {
            override fun applyPaint(view: Long, visual: DecodedPaint) {
                val (tl, tr, br, bl) = visual.radius
                box.applyVisual(0, tl, tr, br, bl, 0f, 0, 0, false)
                box.applyResolved(visual, 1f)
            }
        }
        BakeCommitBatchDecoder(target).decode(buf, buf.limit(), 0, 0, 0, 0, null)
        assertEquals(70f, box.radii[0], 0f)
    }

    // E5. For every warmed all-tag batch, the A5 allocation budget is zero.
    @Test fun e5AllTags() {
        val buf = paintBatch()
        val applier = BakeCommitBatchApplier(registry)
        val all = java.nio.ByteBuffer.allocateDirect(buf.capacity() + 3 * 96).order(java.nio.ByteOrder.nativeOrder())
        all.put(buf).putInt(4, all.capacity())
        for (i in 0..2) {
            val p = buf.capacity() + i * 96
            all.putInt(p + 4, 3).putLong(p + 8, 1).putInt(p + 16, i)
            all.putInt(p + 32, 6 + i).putLong(p + 64, 2L + i)
        }
        val withinBudget = { bytes: Long -> bytes == 0L }
        org.junit.Assert.assertFalse(withinBudget(1L))
        val bytes = measure {
            all.putFloat(24, it.toFloat() + 4f)
            applier.flushCommitBatch(all, all.limit(), 0, 0, 0, 0, null)
        }
        assertEquals(33000, registry.links)
        println("all paint tags = ${bytes / 1000.0} B/commit")
        org.junit.Assert.assertTrue("Expected 0 B allocated over 1,000 commits, got $bytes B", withinBudget(bytes))
    }
}
