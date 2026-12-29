package com.bakenative

import android.app.Activity
import android.view.ViewGroup
import com.bakenative.batch.DecodedListConfig
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

/**
 * A page with several lists from its first screen until JavaScript runs, through `loadBundle` and `startHermesIfNeeded`.
 * Each list hears then which rows its slots show, and each of these events ends with a walk over all lists.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "w400dp-h800dp-mdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class ListsWhenJavaScriptStartsTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val main = shadowOf(controller.get().mainLooper)
    private lateinit var root: BakeNativeRootView
    private val registry get() = root.host.batchRegistry

    /** The rows that JavaScript drew: by node, then by slot. */
    private val drawn = HashMap<Long, HashMap<Int, Int>>()

    @Before
    fun openRoot() {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(controller.get())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.holdHydration = true
        controller.get().setContentView(root, ViewGroup.LayoutParams(300, 600))
        settle()
    }

    @After
    fun closeRoot() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    private fun settle() = main.idleFor(Duration.ofSeconds(1))

    private fun view(list: Int) = 10L + 20 * list

    private fun node(list: Int) = 100L + list

    private fun listView(list: Int) = registry.lookup(view(list)) as BakeRecyclerList

    /** In a commit: a list of 100 rows of 50 dp, 150 dp high, with a slot for each of the first rows. */
    private fun addList(list: Int, observe: Boolean = false) {
        val id = view(list)
        registry.createView(id, HostNodeKind.List, 0)
        val handlers = if (observe) HANDLER_SCROLL or HANDLER_LIST_BIND_ONLY else HANDLER_SCROLL
        val flags = if (observe) LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_VISIBLE_ITEMS else LIST_FLAG_DYNAMIC_HEIGHT
        registry.setHandlers(id, node(list), handlers)
        registry.lists.setListConfig(id, DecodedListConfig(100, 0, flags, 50f))
        registry.setFrame(id, 0f, 150f * list, 300f, 150f)
        for (slot in 0 until SLOTS) {
            registry.createView(id + 1 + slot, HostNodeKind.View, 0)
            registry.setFrame(id + 1 + slot, 0f, 0f, 300f, 50f)
            registry.insertChild(id, id + 1 + slot, slot)
        }
        registry.insertChild(1L, id, list)
    }

    private fun removeList(list: Int) = registry.commit {
        registry.removeChild(1L, view(list))
        registry.releaseView(view(list))
    }

    /** The first screen has three lists, and the reader moves each before JavaScript runs. */
    private fun showLists() {
        NativeCalls.inNextCommit = { registry.commit { for (i in 0 until 3) addList(i) } }
        root.loadBundle(byteArrayOf(0), byteArrayOf(0), 300f, 600f)
        assertTrue("SETUP: no first screen", root.isSnapshotHeld)
        root.pageScrollView.applyFrame(0, 0, 300, 600)
        settle()
        for (i in 0 until 3) listView(i).scrollToDp(0f, 1000f, animated = false)
        settle()
        assertEquals("SETUP: JavaScript has not started", emptyList<Any>(), NativeCalls.nodeEvents)
        for (i in 0 until 3) assertTrue("SETUP: list $i shows row 20", rowsOf(i).containsValue(20))
    }

    private fun rowsOf(list: Int) = (0 until SLOTS).associateWith { listView(list).boundRowForSlotForTest(it) }.filterValues { it >= 0 }

    private fun startHermes(onBind: (list: Int) -> Unit = {}) {
        NativeCalls.onNodeEvent = { nodePtr, type, payload ->
            if (type == "bind") {
                val slot = Math.floorDiv(payload.toLong(), LIST_BIND_SLOT_MULTIPLIER.toLong()).toInt()
                drawn.getOrPut(nodePtr) { HashMap() }[slot] = (payload - slot * LIST_BIND_SLOT_MULTIPLIER).toInt()
                onBind((nodePtr - node(0)).toInt())
            }
        }
        root.startHermesIfNeeded()
        assertTrue("SETUP: JavaScript did not start", root.isHydrated)
    }

    /** A slot that shows the row with its own number was drawn by the first screen. */
    private fun assertDrawn(list: Int) {
        val rows = rowsOf(list)
        assertEquals("the rows that JavaScript drew in list $list", rows, rows.mapValues { (slot, _) -> drawn[node(list)]?.get(slot) ?: slot })
    }

    @Test
    fun eachListHearsWhichRowsItShows() {
        showLists()
        startHermes()
        for (i in 0 until 3) assertDrawn(i)
        settle()
        for (i in 0 until 3) assertDrawn(i)
    }

    /** JavaScript commits in the first event: it takes the second list away and brings a new one. */
    @Test
    fun aListThatLeavesInTheEventOfAnotherHearsNothing() {
        showLists()
        var isFirst = true
        startHermes {
            if (isFirst) {
                isFirst = false
                removeList(1)
                registry.commit { addList(3) }
            }
        }
        settle()
        assertFalse("SETUP: no event came", isFirst)
        assertNull("events for the list that is gone", drawn[node(1)])
        for (i in listOf(0, 2, 3)) assertDrawn(i)
    }

    @Test
    fun visibleRowsAfterHydrationAndScrollWithoutScrollListener() {
        NativeCalls.inNextCommit = { registry.commit { addList(0, observe = true) } }
        root.loadBundle(byteArrayOf(0), byteArrayOf(0), 300f, 600f)
        root.pageScrollView.applyFrame(0, 0, 300, 600)
        settle()
        listView(0).scrollToDp(0f, 1000f, animated = false)
        settle()
        assertTrue(NativeCalls.nodeEvents.isEmpty())
        startHermes()
        settle()
        listView(0).scrollToDp(0f, 1050f, animated = false)
        settle()
        assertEquals(
            listOf("{\"indices\":[20,21,22]}", "{\"indices\":[21,22,23]}"),
            NativeCalls.nodeEvents.filter { it.first == "visibleitemschange" }.map { it.second },
        )
        assertFalse(NativeCalls.nodeEvents.any { it.first == "scroll" })
        assertFalse("visibleitemschange" in NativeCalls.nestedNodeEvents)
    }

    private companion object {
        const val SLOTS = 8
    }
}
