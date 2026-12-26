package com.bakenative

import android.view.View
import kotlin.math.abs
import kotlin.math.max
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * The rows of a RecyclerView lie inside the padding and the border of the list, and the padding scrolls with them. The
 * list is at 40, 120 of a page that is larger. One pixel is one dp.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "mdpi")
class ListPaddingTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private var content = 0f to 0f
    private val bound = ArrayList<Int>()
    private var seq = 0

    private fun list(case: PaddingCase): BakeRecyclerList {
        val context = RuntimeEnvironment.getApplication()
        val list = BakeRecyclerList(context)
        if (case.rtl) list.layoutDirection = View.LAYOUT_DIRECTION_RTL
        repeat(14) { list.registerSlot(it, BakeView(context)) }
        list.setBindHandlers({ _, row -> bound.add(row) }, null)
        list.onContentSize = { w, h -> content = w to h }
        list.setListEdges(case.edges)
        list.setListFlags(case.flags)
        list.setListConfig(case.count, 50f, case.across)
        list.applyFrame(40, 120, 40 + case.width.toInt(), 120 + case.height.toInt())
        return list
    }

    private fun named(name: String) = PaddingCase.all().single { it.name == name }

    private fun BakeRecyclerList.view(row: Int): View? = (0 until childCount).map { getChildAt(it) }
        .firstOrNull { (getChildViewHolder(it) as SlotViewHolder).boundRow == row }

    private fun BakeRecyclerList.row(row: Int): List<Float>? =
        view(row)?.let { listOf(it.left, it.top, it.width, it.height).map(Int::toFloat) }

    private fun BakeRecyclerList.take(step: PaddingCase.Step) {
        if (step.row >= 0) applyScrollToIndex(++seq, step.row, false)
        if (step.toEnd) applyScrollToIndex(++seq, LIST_GOAL_END, false)
        if (!step.to.isNaN()) scrollToDp(step.to, step.to)
        step.padding?.let(::setListEdges)
        if (step.add > 0) setListConfig(metrics.itemCount + step.add, 50f, isAcross)
    }

    private val BakeRecyclerList.isAcross get() = layoutManager!!.canScrollHorizontally()

    private fun wrong(case: PaddingCase, list: BakeRecyclerList, at: PaddingCase.At): String? {
        val offset = list.currentScrollOffsetDp().let { if (case.across) it.first else it.second }
        if (abs(offset - at.offset) > 0.01f) return "offset $offset, not ${at.offset}"
        val box = if (case.across) case.width else case.height
        val size = max(box, if (case.across) content.first else content.second)
        if (abs(size - at.content - 2 * case.border) > 0.01f) return "content $size, not ${at.content} and the border"
        for ((row, want) in case.show.zip(at.rows)) {
            val got = list.row(row)
            val (start, length) = if (case.across) want[0] to want[2] else want[1] to want[3]
            val inView = start < box - case.border && start + length > case.border
            if (got == null && inView) return "row $row is not there"
            if (got != null && got.zip(want).any { (a, b) -> abs(a - b) > 0.01f }) return "row $row at $got, not $want"
        }
        return null
    }

    /** Those where a row gets another height need a row that is not on the screen: [BakeListPaddingTest] has them. */
    @Test
    fun theRowsAreWhereChromiumPutsThem() {
        val cases = PaddingCase.all().filterNot { it.changesHeights }
        assertEquals("SETUP: cases", 24, cases.size)
        val wrong = cases.mapNotNull { case ->
            val list = list(case)
            val lines = listOfNotNull(wrong(case, list, case.at)?.let { "at first: $it" }) + case.steps.mapNotNull { step ->
                list.take(step)
                wrong(case, list, step.at)?.let { "${step.text}: $it" }
            }
            if (lines.isEmpty()) null else "${case.name}: ${lines.joinToString("\n    ")}"
        }
        assertTrue("${wrong.size} of ${cases.size}:\n${wrong.joinToString("\n")}", wrong.isEmpty())
    }

    /** The rows that stay in view keep their views. */
    @Test
    fun aChangeOfThePaddingBindsOnlyTheRowsThatComeIn() {
        val case = named("padding")
        val list = list(case)
        list.scrollToDp(0f, 260f)
        val row = checkNotNull(list.view(6)) { "SETUP: row 6 is in view" }
        assertEquals("SETUP: row 5 is at the upper edge", 0f, list.row(5)?.get(1))
        bound.clear()
        list.setListEdges(case.edges.copy(paddingTop = 20f))
        assertEquals(0f to 260f, list.currentScrollOffsetDp())
        assertEquals(60f, list.row(6)?.get(1))
        assertSame(row, list.view(6))
        assertEquals("row 4 comes in at the top", listOf(4), bound)
    }

    @Test
    fun theSamePaddingAgainDoesNothing() {
        val case = named("padding and a border")
        val list = list(case)
        var reports = 0
        list.onContentSize = { _, _ -> reports++ }
        list.setListEdges(case.edges.copy())
        assertEquals(0, reports)
        assertFalse(list.isLayoutRequested)
    }

    /** One commit has the box, the padding and the rows. The last thing that JavaScript hears is where the list rests. */
    @Test
    fun theBoxAndThePaddingOfOneCommitGoTogether() {
        val case = named("follows its end, more padding below")
        val list = list(case)
        val said = ArrayList<Float>()
        list.onScrollEvent = { _, y, _, _, _, _, _ -> said += y }
        list.applyFrameDeferred(40, 120, 240, 320)
        list.queueListEdges(case.edges.copy(paddingBottom = 80f))
        list.queueListConfig(12, 50f, false)
        list.flushPendingUpdates()
        assertEquals("10 + 600 + 80 less 196", 0f to 494f, list.currentScrollOffsetDp())
        assertEquals(listOf(42f, 68f, 136f, 50f), list.row(11))
        assertEquals(494f, said.last())
    }
}
