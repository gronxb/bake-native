package com.bakenative

import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * The rows of a `<List>` lie inside its padding, and the padding scrolls with them, as in a scroller of a
 * browser. The list is 300 x 200, its padding 20 / 32 / 40 / 16 (top, right, bottom, left), a row 50.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "mdpi")
class ListPaddingTest {
    private val places = HashMap<Int, Pair<Float, Float>>()
    private var content = 0f to 0f

    private fun list(count: Int, across: Boolean = false, flags: Int = 0, rtl: Boolean = false): BakeRecyclerList {
        val context = RuntimeEnvironment.getApplication()
        val list = BakeRecyclerList(context)
        if (rtl) list.layoutDirection = View.LAYOUT_DIRECTION_RTL
        repeat(10) { list.registerSlot(it, BakeView(context)) }
        list.onSlotLayout = { _, row, x, y -> if (row >= 0) places[row] = x to y }
        list.onContentSize = { w, h -> content = w to h }
        list.setListFlags(flags)
        list.setContentInsets(20f, 32f, 40f, 16f)
        list.setListConfig(count, 50f, across)
        list.applyFrame(0, 0, 300, 200)
        return list
    }

    private fun BakeRecyclerList.row(row: Int): List<Int> {
        val view = findViewHolderForAdapterPosition(metrics.adapterPosToDataRow(row))!!.itemView
        return listOf(view.left, view.top, view.width, view.height)
    }

    @Test
    fun rowsStartInsideThePadding() {
        for (rtl in listOf(false, true)) {
            val list = list(20, rtl = rtl)
            assertEquals("rtl $rtl", listOf(16, 20, 252, 50), list.row(0))
            assertEquals("rtl $rtl", listOf(16, 70, 252, 50), list.row(1))
            assertEquals("the core hears the same place", 16f to 70f, places[1])
            assertEquals("the padding is part of the content", 300f to 1060f, content)
        }
    }

    @Test
    fun thePaddingAtTheEndComesAfterTheLastRow() {
        val list = list(20)
        list.scrollToDp(0f, 5000f)
        assertEquals(0f to 860f, list.currentScrollOffsetDp())
        assertEquals(listOf(16, 110, 252, 50), list.row(19))
    }

    /** As `scrollIntoView({ block: 'start' })`: the row is at the edge of the scrollport, not below the padding. */
    @Test
    fun scrollToIndexCountsThePadding() {
        val list = list(20)
        list.applyScrollToIndex(1, 5, false)
        assertEquals(0f to 270f, list.currentScrollOffsetDp())
        assertEquals(listOf(16, 0, 252, 50), list.row(5))
    }

    @Test
    fun aHorizontalListHasThePaddingAtItsStartAndEnd() {
        val list = list(20, across = true)
        assertEquals(listOf(16, 20, 50, 140), list.row(0))
        assertEquals(16f to 20f, places[0])
        assertEquals(1048f to 200f, content)
        list.scrollToDp(5000f, 0f)
        assertEquals(748f to 0f, list.currentScrollOffsetDp())
        assertEquals(listOf(218, 20, 50, 140), list.row(19))
    }

    @Test
    fun aShortListAtTheEndStaysAboveThePadding() {
        for (flags in listOf(LIST_FLAG_ALIGN_END, LIST_FLAG_INVERTED)) {
            val list = list(2, flags = flags)
            val last = if (flags == LIST_FLAG_INVERTED) 0 else 1
            assertEquals("flags $flags", listOf(16, 110, 252, 50), list.row(last))
            assertEquals("flags $flags", 300f to 200f, content)
        }
    }

    @Test
    fun aListThatStaysAtTheEndShowsThePaddingBelowTheLastRow() {
        val list = list(20, flags = LIST_FLAG_STICKY_BOTTOM)
        assertEquals(listOf(16, 110, 252, 50), list.row(19))
        list.setListConfig(21, 50f)
        assertEquals(listOf(16, 110, 252, 50), list.row(20))
    }
}
