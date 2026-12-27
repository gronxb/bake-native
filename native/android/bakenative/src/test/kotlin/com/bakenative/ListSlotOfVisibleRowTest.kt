package com.bakenative

import android.os.Looper
import android.view.View
import android.view.ViewGroup
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A list of 300 x 200 with rows of 20 and 6 slots: 10 rows are in view. JavaScript makes no more slots here. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class ListSlotOfVisibleRowTest {
    @get:Rule val coreListGoals = CoreListGoals()
    @get:Rule val shownActivity = ShownActivity()

    private val activity = shownActivity.activity
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private val binds = mutableListOf<Pair<Int, Int>>()

    private fun settle() = main.idleFor(Duration.ofSeconds(5))

    private fun list(flags: Int): BakeRecyclerList {
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        settle()
        root.pageScrollView.applyFrame(0, 0, 600, 800)
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        val slots = List(SLOTS) { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        list.setBindHandlers(
            onBind = { slot, row ->
                if (slot < SLOTS) {
                    binds += slot to row
                    host.setFrame(slots[slot], 0f, 0f, 300f, 20f)
                }
            },
            onUnbind = null,
        )
        host.setListFlags(list, flags)
        host.setListConfig(list, 100, 20f, false)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        settle()
        return list
    }

    private fun rowsWithSlot(list: BakeRecyclerList) = (0 until SLOTS).map(list::boundRowForSlotForTest)

    @Test
    fun aVisibleRowKeepsItsSlotHoweverManyRowsLackOne() {
        for (flags in listOf(0, LIST_FLAG_DYNAMIC_HEIGHT)) {
            binds.clear()
            val list = list(flags)
            assertEquals("$flags: 10 rows in view", 10, list.childCount)
            assertEquals("$flags: no slot is bound to a second row", (0 until SLOTS).map { it to it }.toSet(), binds.toSet())
            // Rows 0 and 1 leave. The others keep their slots, and the two free ones go to rows that had none.
            list.scrollToDp(0f, 40f)
            settle()
            val rows = rowsWithSlot(list)
            assertEquals("$flags: the rows still in view", listOf(2, 3, 4, 5), rows.drop(2))
            assertEquals("$flags: ${rows.take(2)} had no slot", 2, rows.take(2).count { it in 6..11 })
            // All of them leave.
            list.scrollToDp(0f, 1000f)
            settle()
            assertEquals("$flags: ${rowsWithSlot(list)}", SLOTS, rowsWithSlot(list).toSet().count { it in 50..59 })
        }
    }

    private companion object {
        const val SLOTS = 6
    }
}
