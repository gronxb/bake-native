package com.bakenative

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Each row in view has a slot, whatever number of slots a List starts with. The list asks JavaScript for the slots that it
 * lacks: it binds a slot that is not there yet to the row that needs it. A list of 300 x 200 that starts with 3 slots.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListGrowingSlotsTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val shownActivity = ShownActivity()

    private val activity = shownActivity.activity
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())

    // The pool of the renderers: an ask gives as many slots and a quarter more, and a new slot shows its named row first.
    private val slots = ArrayList<View>()
    private val shown = HashMap<Int, Int>()
    private val named = HashMap<Int, Int>()
    private val drawn = HashMap<Int, Int>()
    private var capacity = 3
    private var asks = 0
    private var renders = 0
    private var count = 400

    /** Off: a render waits for [render]. */
    private var answers = true
    private var renderPosted = false
    private var high = 20f

    private fun settle() = main.idleFor(Duration.ofSeconds(5))

    private fun draw(slot: Int, row: Int) {
        if (shown.put(slot, row) == row) return
        drawn[row] = (drawn[row] ?: 0) + 1
        root.host.setFrame(slots[slot], 0f, 0f, 300f, high)
    }

    private fun render(list: BakeRecyclerList) {
        renders++
        root.withDeferredListSync {
            while (slots.size > count) {
                root.host.removeChild(list, slots.removeAt(slots.lastIndex))
                shown.remove(slots.size)
            }
            while (slots.size < minOf(capacity, count)) {
                val slot = root.host.createView(VIEW_KIND_VIEW)
                slots += slot
                draw(slots.lastIndex, named[slots.lastIndex] ?: slots.lastIndex)
                root.host.insertChild(list, slot, slots.lastIndex)
            }
        }
    }

    private fun bind(list: BakeRecyclerList, slot: Int, row: Int) {
        if (slot == LIST_ASKS_FOR_ITEMS) return
        if (slot < slots.size) return draw(slot, row)
        asks++
        named[slot] = row
        // From the ask on: an inverted list gives the first slots, which JavaScript has drawn already, to other rows.
        drawn.remove(row)
        if (slot >= capacity) capacity = slot + 1 + (slot + 4) / 4
        if (!answers || renderPosted) return
        renderPosted = true
        list.post {
            renderPosted = false
            render(list)
        }
    }

    private fun open(flags: Int, estimate: Float, high: Float, rows: Int = 400): BakeRecyclerList {
        slots.clear()
        for (map in listOf(shown, named, drawn)) map.clear()
        capacity = 3
        asks = 0
        renders = 0
        count = rows
        this.high = high
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        main.idle()
        root.pageScrollView.applyFrame(0, 0, 600, 800)
        return newView(flags, estimate, ::render)
    }

    /** A view for the list. [fill] gives it its slots. */
    private fun newView(flags: Int, estimate: Float, fill: (BakeRecyclerList) -> Unit): BakeRecyclerList {
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        list.setBindHandlers(onBind = { slot, row -> bind(list, slot, row) }, onUnbind = null)
        fill(list)
        host.setListFlags(list, flags)
        host.setListConfig(list, count, estimate, false)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        return list
    }

    /** The view goes and another one takes its slots, as when the core makes it anew. The pool of JavaScript stays. */
    private fun replace(old: BakeRecyclerList): BakeRecyclerList {
        old.setBindHandlers(null, null)
        slots.forEach { root.host.removeChild(old, it) }
        root.pageScrollView.removeView(old)
        return newView(0, 20f) { list -> slots.forEachIndexed { i, slot -> root.host.insertChild(list, slot, i) } }
    }

    /** The rows in view that no slot shows. */
    private fun blank(list: BakeRecyclerList): List<Int> {
        val rows = slots.indices.map(list::boundRowForSlotForTest).toSet()
        return (0 until list.childCount).map(list::getChildAt).filter { it.top < list.height && it.bottom > 0 }
            .map { list.metrics.adapterPosToDataRow(list.getChildAdapterPosition(it)) }.filter { it !in rows }
    }

    @Test
    fun eachRowInViewHasASlotWhateverTheFirstNumberIs() {
        for ((what, flags, estimate, high) in listOf(
            Case("one height", 0, 20f, 20f),
            Case("as high as the estimate", LIST_FLAG_DYNAMIC_HEIGHT, 20f, 20f),
            Case("lower than the estimate", LIST_FLAG_DYNAMIC_HEIGHT, 40f, 15f),
            Case("stickyToBottom", LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_STICKY_BOTTOM, 20f, 20f),
            Case("from the last row to the first", LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_INVERTED, 20f, 20f),
        )) {
            val list = open(flags, estimate, high)
            settle()
            assertEquals("$what: rows without a slot", emptyList<Int>(), blank(list))
            assertEquals("$what: named rows that are drawn twice", emptyList<Int>(), named.values.filter { (drawn[it] ?: 0) > 1 })
            val before = renders
            for (to in listOf(910f, 5000f, 105f)) {
                list.scrollToDp(0f, to)
                settle()
                assertEquals("$what: at $to", emptyList<Int>(), blank(list))
            }
            assertTrue("$what: a scroll finds the slots, $renders renders after $before", renders <= before + 1)
        }
    }

    @Test
    fun rowsThatStandAtTheEndOfTheListHaveTheirSlots() {
        val list = open(LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_ALIGN_END, 20f, 20f, rows = 8)
        settle()
        assertEquals("the last of 8 rows is at the end of the 200", 200, list.getChildAt(list.childCount - 1).bottom)
        assertEquals("rows without a slot", emptyList<Int>(), blank(list))
        assertEquals("slots", 8, slots.size)
    }

    @Test
    fun aSlowRenderIsAskedForOnceAndALargerViewAsksAgain() {
        answers = false
        val list = open(0, 20f, 20f)
        settle()
        assertEquals("10 rows in view and 3 slots", 7, asks)
        assertEquals("each new slot is for a row that lacks one", (3..9).associateWith { it }, named)
        for (step in 1..5) {
            list.scrollToDp(0f, 20f * step)
            settle()
        }
        assertEquals("the render is on its way", 7, asks)
        root.host.setFrame(list, 40f, 120f, 300f, 400f)
        settle()
        assertEquals("20 rows in view", 7 + 17, asks)
        render(list)
        assertEquals("the commit that brings the slots shows them", emptyList<Int>(), blank(list))
        settle()
        assertEquals("one render", listOf(2, 7 + 17), listOf(renders, asks))
    }

    @Test
    fun dataThatShrinksBeforeTheRenderHasItsSlotsWhenItGrowsAgain() {
        answers = false
        val list = open(0, 20f, 20f)
        settle()
        assertEquals("10 rows in view and 3 slots", 7, asks)
        for (rows in listOf(2, 400)) {
            count = rows
            root.withDeferredListSync {
                root.host.setListConfig(list, rows, 20f, false)
                render(list)
            }
            settle()
            assertEquals("$rows rows: without a slot", emptyList<Int>(), blank(list))
        }
        assertEquals("the need was told, and JavaScript kept it", listOf(13, 7), listOf(slots.size, asks))
    }

    @Test
    fun aNewViewOfTheListHasTheSlotsThatTheOldOneAskedFor() {
        answers = false
        var list = open(0, 20f, 20f)
        settle()
        assertEquals("10 rows in view and 3 slots", 7, asks)
        list = replace(list)
        settle()
        assertEquals("a new view does not know of the ask before it", 14, asks)
        render(list)
        settle()
        assertEquals("rows without a slot", emptyList<Int>(), blank(list))
        list = replace(list)
        settle()
        assertEquals("a new view after the render", emptyList<Int>(), blank(list))
        assertEquals("slots, asks and renders", listOf(13, 14, 2), listOf(slots.size, asks, renders))
    }

    private data class Case(val what: String, val flags: Int, val estimate: Float, val high: Float)
}
