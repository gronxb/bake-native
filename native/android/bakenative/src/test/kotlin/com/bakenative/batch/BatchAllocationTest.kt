package com.bakenative.batch

import com.bakenative.allocationCounter
import java.lang.management.CompilationMXBean
import java.lang.management.ManagementFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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
        override fun setTextInsets(
            view: Long, top: Float, right: Float, bottom: Float, left: Float, unbroken: Boolean,
        ) {
            total += bottom
            if (unbroken) whole++
        }
        var whole = 0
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
        override fun setScrollHandlers(
            view: Long, nodeId: Long, mask: Int, interval: Float, paging: Boolean, events: Boolean,
        ) {
            check(view == 2L && nodeId == 0x100000011L && mask == 7 && paging != events)
            total += interval
        }
        override fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean) { total += y }
        override fun setA11y(view: Long, a11y: DecodedA11y) { total += a11y.label.length }
    }

    private fun interface CommitOp {
        fun run(index: Int)
    }

    private val bean = allocationCounter()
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
        assertTrue("Expected an allocation on every commit", bytes > 0L)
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
    fun scrollOptionChangesAllocateNothingInTheDecoder() {
        val applier = BakeCommitBatchApplier(registry)
        val tags = byteArrayOf(21)
        val words = intArrayOf(2, 0, 17, 1, 7, 0, 1)
        val buffer = fixtureBuffer(tags, words, FloatArray(1), emptyArray())
        val bytes = measure {
            buffer.putInt(4 + 5 * 4, it % 2)
            buffer.putInt(4 + 6 * 4, 1 - it % 2)
            buffer.putFloat(4 + words.size * 4, it + 5f)
            applier.flushCommitBatch(buffer, tags.size, words.size, 1, 0, 0, null)
        }
        assertEquals("Expected 0 B allocated over 1,000 scroll option commits", 0L, bytes)
    }

    @Test
    fun textInsetsAllocateNothing() {
        val applier = BakeCommitBatchApplier(registry)
        val tags = byteArrayOf(19)
        val words = intArrayOf(2, 0, 0)
        val values = FloatArray(4)
        val buffer = fixtureBuffer(tags, words, values, emptyArray())
        val bytes = measure {
            buffer.putInt(4 + 2 * 4, it % 2)
            buffer.putFloat(4 + words.size * 4 + 2 * 4, it.toFloat() + 5f)
            applier.flushCommitBatch(buffer, tags.size, words.size, values.size, 0, 0, null)
        }
        assertTrue("SETUP: unbroken lines come and go", registry.whole > 0)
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
        assertTrue("Expected 0 B allocated over 1,000 commits, got $bytes B", withinBudget(bytes))
    }

    private class FakeOverlayNode(val name: String) {
        var parent: FakeOverlayNode? = null
        val children = ArrayList<FakeOverlayNode>(4)
        var hoisted = false
        var a11y = 0
        var l = 0
        var t = 0
        var r = 0
        var b = 0
    }

    private class SpyOverlayHostOps : com.bakenative.OverlayHostOps {
        var requestLayoutCount = 0
        var bringToFrontCount = 0
        var reparentCount = 0
        var frameWriteCount = 0
        var a11yWriteCount = 0

        override fun parentOf(view: Any): Any? = (view as FakeOverlayNode).parent
        override fun indexOfChild(parent: Any, child: Any): Int =
            (parent as FakeOverlayNode).children.indexOf(child as FakeOverlayNode)
        override fun childCount(container: Any): Int = (container as FakeOverlayNode).children.size
        override fun childAt(container: Any, index: Int): Any? {
            val list = (container as FakeOverlayNode).children
            return if (index in 0 until list.size) list[index] else null
        }
        override fun removeFromParent(parent: Any, child: Any) {
            val p = parent as FakeOverlayNode
            val c = child as FakeOverlayNode
            p.children.remove(c)
            c.parent = null
            reparentCount++
            requestLayoutCount++
        }
        override fun addChild(container: Any, child: Any) {
            val p = container as FakeOverlayNode
            val c = child as FakeOverlayNode
            p.children.add(c)
            c.parent = p
            reparentCount++
            requestLayoutCount++
        }
        override fun addChildAt(container: Any, child: Any, index: Int) {
            val p = container as FakeOverlayNode
            val c = child as FakeOverlayNode
            p.children.add(index.coerceIn(0, p.children.size), c)
            c.parent = p
            reparentCount++
            requestLayoutCount++
        }
        override fun bringToFront(child: Any) {
            val c = child as FakeOverlayNode
            val p = c.parent ?: return
            p.children.remove(c)
            p.children.add(c)
            bringToFrontCount++
            requestLayoutCount++
        }
        override fun setHoisted(view: Any, active: Boolean) {
            (view as FakeOverlayNode).hoisted = active
        }
        override fun clearStickyOffset(view: Any) {}
        override fun getA11y(view: Any): Int = (view as FakeOverlayNode).a11y
        override fun setA11y(view: Any, value: Int) {
            val n = view as FakeOverlayNode
            if (n.a11y != value) {
                n.a11y = value
                a11yWriteCount++
            }
        }
        override fun applyFrame(
            view: Any,
            isModal: Boolean,
            xDp: Float,
            yDp: Float,
            wDp: Float,
            hDp: Float,
            density: Float,
            rec: com.bakenative.HoistedOverlayRecord,
        ) {
            val n = view as FakeOverlayNode
            val l = Math.round(xDp * density)
            val t = Math.round(yDp * density)
            val r = Math.round((xDp + wDp) * density)
            val b = Math.round((yDp + hDp) * density)
            if (rec.appliedFrameL != l || rec.appliedFrameT != t || rec.appliedFrameR != r || rec.appliedFrameB != b ||
                n.l != l || n.t != t || n.r != r || n.b != b
            ) {
                n.l = l; n.t = t; n.r = r; n.b = b
                rec.appliedFrameL = l; rec.appliedFrameT = t; rec.appliedFrameR = r; rec.appliedFrameB = b
                frameWriteCount++
                requestLayoutCount++
            }
        }
        override fun reapplyFrameOnRestore(view: Any) {
            frameWriteCount++
        }
        override fun disableLightDismiss(view: Any) {}
        override fun frameMatches(
            view: Any,
            isModal: Boolean,
            l: Int,
            t: Int,
            r: Int,
            b: Int,
            rec: com.bakenative.HoistedOverlayRecord,
        ): Boolean {
            if (rec.appliedFrameL != l || rec.appliedFrameT != t || rec.appliedFrameR != r || rec.appliedFrameB != b) {
                return false
            }
            if (isModal) return true
            val n = view as FakeOverlayNode
            return n.l == l && n.t == t && n.r == r && n.b == b
        }

        fun resetCounts() {
            requestLayoutCount = 0
            bringToFrontCount = 0
            reparentCount = 0
            frameWriteCount = 0
            a11yWriteCount = 0
        }
    }

    @Test
    fun openMenuAndModalSteadyStateCommitsAllocateZeroBytesAndZeroLayoutPasses() {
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

        val opsSpy = SpyOverlayHostOps()
        val clipParent = FakeOverlayNode("clip")
        val pageParent = FakeOverlayNode("page")
        val inlineContainer = FakeOverlayNode("inlineContainer")
        val modalContainer = FakeOverlayNode("modalContainer")
        val backdrop = FakeOverlayNode("backdrop")
        opsSpy.addChild(modalContainer, backdrop)

        val menuView = FakeOverlayNode("menuOverlay")
        val modalView = FakeOverlayNode("modalDialog")
        opsSpy.addChild(clipParent, menuView)
        opsSpy.addChild(pageParent, modalView)

        val activeScratch = ArrayList<com.bakenative.ResolvedOverlaySlot>(2).apply {
            add(com.bakenative.ResolvedOverlaySlot())
            add(com.bakenative.ResolvedOverlaySlot())
        }
        val inlineRecords = ArrayList<com.bakenative.HoistedOverlayRecord>(2)
        val modalRecords = ArrayList<com.bakenative.HoistedOverlayRecord>(2)
        val retainedScratch = ArrayList<com.bakenative.HoistedOverlayRecord>(2)
        val density = 3f

        fun populateAndSync() {
            activeScratch[0].set(menuView, 40f, 241f, 200f, 66f, isModal = false, explicitLayer = true, trapFocus = false)
            activeScratch[1].set(modalView, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true)
            com.bakenative.reconcileOverlaySlice(
                entries = activeScratch,
                start = 0,
                end = 1,
                container = inlineContainer,
                baseChildIndex = 0,
                records = inlineRecords,
                retainedScratch = retainedScratch,
                density = density,
                ops = opsSpy,
                a11yHideValue = 4,
            )
            com.bakenative.reconcileOverlaySlice(
                entries = activeScratch,
                start = 1,
                end = 2,
                container = modalContainer,
                baseChildIndex = 1,
                records = modalRecords,
                retainedScratch = retainedScratch,
                density = density,
                ops = opsSpy,
                a11yHideValue = 4,
            )
        }

        // Initial hoist moves both views into their overlay containers.
        populateAndSync()
        assertEquals(inlineContainer, menuView.parent)
        assertEquals(modalContainer, modalView.parent)

        // Warm up HotSpot tiered compilation before measuring allocation and 1-frame commit cost.
        opsSpy.resetCounts()
        repeat(100_000) {
            buffer.putFloat(44 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, strings.size, null)
            populateAndSync()
        }
        assertEquals(0, opsSpy.requestLayoutCount)

        // Measure baseline 1-frame commit cost (no overlay sync, matching origin/main empty path).
        repeat(10_000) {
            buffer.putFloat(44 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, strings.size, null)
        }
        val baseStartNs = System.nanoTime()
        repeat(10_000) {
            buffer.putFloat(44 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, strings.size, null)
        }
        val baseNsPerCommit = (System.nanoTime() - baseStartNs) / 10_000.0

        // Measure 100 steady-state commits behind open menu + open modal: MUST be 0 B and 0 requestLayout passes.
        opsSpy.resetCounts()
        val allocStart = bean.currentThreadAllocatedBytes
        val overlayStartNs = System.nanoTime()
        repeat(100) {
            buffer.putFloat(44 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, strings.size, null)
            populateAndSync()
        }
        val overlay100Ns = System.nanoTime() - overlayStartNs
        val allocBytes100 = bean.currentThreadAllocatedBytes - allocStart

        // Also measure 10,000 commits for stable 1-frame timing comparison.
        val overlay10kStartNs = System.nanoTime()
        repeat(10_000) {
            buffer.putFloat(44 + ints.size * 4, it.toFloat())
            applier.flushCommitBatch(buffer, 40 + ops.size, ints.size, floats.size, strings.size, strings.size, null)
            populateAndSync()
        }
        val overlayNsPerCommit = (System.nanoTime() - overlay10kStartNs) / 10_000.0

        println(
            "openMenuAndModal 100 commits: alloc=${allocBytes100} B (${allocBytes100 / 100.0} B/commit), " +
                "requestLayout=${opsSpy.requestLayoutCount}, bringToFront=${opsSpy.bringToFrontCount}, " +
                "reparent=${opsSpy.reparentCount}, frameWrites=${opsSpy.frameWriteCount}, a11yWrites=${opsSpy.a11yWriteCount}; " +
                "1-frame cost: baseline=${String.format("%.1f", baseNsPerCommit)} ns vs open-overlays=${String.format("%.1f", overlayNsPerCommit)} ns " +
                "(100-commit avg=${String.format("%.1f", overlay100Ns / 100.0)} ns)",
        )
        assertEquals("Expected 0 B allocated across 100 steady-state commits behind open menu + modal", 0L, allocBytes100)
        assertEquals("Expected 0 extra requestLayout() passes", 0, opsSpy.requestLayoutCount)
        assertEquals("Expected 0 bringToFront() calls", 0, opsSpy.bringToFrontCount)
        assertEquals("Expected 0 reparenting calls", 0, opsSpy.reparentCount)
        assertEquals("Expected 0 frame writes", 0, opsSpy.frameWriteCount)
        assertEquals("Expected 0 a11y writes", 0, opsSpy.a11yWriteCount)

        // Closing overlays shrinks active count to 0 and clears all scratch view references.
        com.bakenative.restoreHoistedOverlayList(inlineRecords, inlineContainer, opsSpy)
        com.bakenative.restoreHoistedOverlayList(modalRecords, modalContainer, opsSpy)
        com.bakenative.clearTrailingOverlaySlots(activeScratch, 0)
        assertEquals(null, activeScratch[0].view)
        assertEquals(null, activeScratch[1].view)
        assertEquals(0, retainedScratch.size)
    }
}
