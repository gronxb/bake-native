package com.bakenative

import kotlin.math.abs
import kotlin.math.max
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What a list with padding and a border works out and tells, without a view, against what Chromium does. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class BakeListPaddingTest {
    @get:Rule val coreListGoals = CoreListGoals()

    /** Every row has its height already. */
    private class Page(private val case: PaddingCase) {
        private val metrics = BakeListMetrics()
        private val frame = BakeListFrame(density = 1f)
        private val places = HashMap<Int, Pair<Float, Float>>()
        private var core = 0f
        private var event = emptyList<Float>()
        private val reports = BakeListReports(metrics, frame).apply {
            onSlotLayout = { _, row, x, y -> places[row] = x to y }
            onContentSize = { w, h -> core = if (case.across) w else h }
            onScrollEvent = { x, y, w, h, viewW, viewH, _ ->
                event = if (case.across) listOf(x, w, viewW) else listOf(y, h, viewH)
            }
        }

        init {
            frame.horizontal = case.across
            metrics.setFlags(LIST_FLAG_DYNAMIC_HEIGHT or case.flags)
            place(case.edges, case.at)
            metrics.setConfig(case.count, 50f)
            for (row in 0 until case.count) metrics.recordMeasuredExtent(row, 50f)
        }

        private fun place(edges: BakeListEdges, at: PaddingCase.At) {
            frame.edges.set(edges)
            frame.set(40, 120, 40 + case.width.toInt(), 120 + case.heightOf(at).toInt())
            metrics.setScrollport(frame.alongDp, edges.paddingStart(case.across), edges.paddingEnd(case.across))
        }

        fun take(step: PaddingCase.Step) {
            if (step.row >= 0) metrics.onProgrammaticScroll(metrics.offsetOf(step.row))
            if (step.toEnd) metrics.onProgrammaticScroll(metrics.offsetOf(LIST_GOAL_END))
            if (!step.to.isNaN()) metrics.onProgrammaticScroll(step.to)
            step.padding?.let { place(it, step.at) }
            for ((row, height) in step.heights) metrics.recordMeasuredExtent(row, height)
            if (step.add > 0) metrics.setConfig(metrics.itemCount + step.add, 50f)
        }

        fun wrong(at: PaddingCase.At): String? {
            val offset = metrics.currentScrollOffsetDp
            reports.contentSize()
            reports.scrollEvent(offset)
            val edges = frame.edges
            val beside = edges.beforeRows(!case.across) + edges.afterRows(!case.across)
            val rows = case.show.flatMap { row ->
                reports.bound(0, row)
                val (x, y) = places.getValue(row)
                val high = metrics.rowExtentDp(row)
                if (case.across) listOf(x - offset, y, high, frame.heightDp - beside) else listOf(x, y - offset, case.width - beside, high)
            }
            // `scrollHeight` of a short list is its viewport in Chromium. Ours is less there, with padding and without.
            val (_, content, viewport) = event
            val got = listOf(offset, max(content, viewport), viewport, metrics.maxScrollDp() - offset) + rows
            val want = listOf(at.offset, at.content, at.viewport, at.fromEnd) + at.rows.flatten()
            val toScroll = max(0f, core - if (case.across) case.width else frame.heightDp)
            return when {
                got.size != want.size || got.zip(want).any { (a, b) -> abs(a - b) > 0.01f } -> "$got, not $want"
                abs(toScroll - metrics.maxScrollDp()) > 0.01f -> "the core would scroll by $toScroll"
                else -> null
            }
        }
    }

    @Test
    fun aListWithPaddingIsWhereChromiumPutsIt() {
        val cases = PaddingCase.all()
        val wrong = cases.mapNotNull { case ->
            val page = Page(case)
            val lines = listOfNotNull(page.wrong(case.at)?.let { "at first: $it" }) + case.steps.mapNotNull { step ->
                page.take(step)
                page.wrong(step.at)?.let { "${step.text}: $it" }
            }
            if (lines.isEmpty()) null else "${case.name}: ${lines.joinToString("\n    ")}"
        }
        assertTrue("${wrong.size} of ${cases.size}:\n${wrong.joinToString("\n")}", wrong.isEmpty())
    }

    @Test
    fun eachSideIsAlongTheListOrBesideIt() {
        val edges = BakeListEdges(1f, 2f, 3f, 4f, 10f, 20f, 30f, 40f)
        fun sides(horizontal: Boolean) = with(edges) {
            listOf(paddingStart(horizontal), paddingEnd(horizontal), borderStart(horizontal), borderEnd(horizontal))
        }
        assertEquals(listOf(1f, 3f, 10f, 30f), sides(horizontal = false))
        assertEquals(listOf(4f, 2f, 40f, 20f), sides(horizontal = true))
        assertEquals(40f, edges.borders(horizontal = false), 0f)
        assertEquals(44f, edges.beforeRows(horizontal = true), 0f)
        assertEquals(22f, edges.afterRows(horizontal = true), 0f)
    }

    /** The decoder reads each batch into the same object. */
    @Test
    fun aCommitKeepsTheNumbersAndNotTheObject() {
        val state = BakeListPendingState()
        val read = BakeListEdges(paddingTop = 1f, borderLeft = 2f)
        state.next.edges(read)
        read.set(BakeListEdges(paddingTop = 9f))
        state.flush {
            assertTrue(it.hasEdges)
            assertEquals(BakeListEdges(paddingTop = 1f, borderLeft = 2f), it.edges)
        }
        state.flush { assertFalse("only once", it.hasEdges) }
    }
}
