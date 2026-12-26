package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.os.Looper
import android.view.ViewGroup
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * What the host asks after each commit and in each frame makes no object: whether a list has a row of a new size, and
 * whether the app shows an action bar. CommitAllocationDeviceTest counts the whole commit on a device.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ListAndWindowAllocationTest {
    @get:Rule val coreListGoals = CoreListGoals()

    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    private fun bytes(turn: () -> Unit, oneObject: Boolean): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                turn()
                if (oneObject) kept = Any()
                i++
            }
        }
        repeat(10) { run(2_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 1000.0
    }

    /** [android]: the same question to Android alone, where Robolectric makes objects of its own. */
    private fun check(name: String, android: () -> Unit = {}, turn: () -> Unit) {
        // First, so that a green line below never comes from a counter that sees nothing.
        assertEquals("SETUP: one object of 16 B is seen, $name", bytes(turn, oneObject = false) + 16, bytes(turn, oneObject = true), 0.0)
        assertEquals("bytes of one turn, $name", bytes(android, oneObject = false), bytes(turn, oneObject = false), 0.0)
    }

    private fun host(activity: Activity) = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    /** A list of 20 rows of 50 dp in 200 dp. With [measured] each row on the screen has 60 dp of its own. */
    private fun addList(host: BakeViewHost, measured: Boolean): BakeRecyclerList {
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slots = List(8) { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        host.setHandlers(list, 7L, HANDLER_SCROLL)
        if (measured) host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 20, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        if (measured) for (slot in slots) host.setFrame(slot, 0f, 0f, 300f, 60f)
        assertTrue("SETUP: rows on the screen", slots.indices.count { list.boundRowForSlotForTest(it) >= 0 } >= 4)
        assertEquals("SETUP: the size of a row", if (measured) 60f else 50f, list.metrics.rowExtentDp(0), 0f)
        return list
    }

    private fun checkLists(name: String, count: Int, measured: Boolean) {
        val host = host(Robolectric.buildActivity(Activity::class.java).setup().get())
        repeat(count) { addList(host, measured) }
        host.flushPendingListUpdates()
        check(name) { host.flushPendingListUpdates() }
    }

    @Test fun aPageWithAList() = checkLists("one list", 1, measured = false)

    /** Each row in view has a slot here, also the one that an edge cuts. */
    @Test
    fun aPageWithAListInTheMiddleOfItsData() {
        val host = host(Robolectric.buildActivity(Activity::class.java).setup().get())
        val list = addList(host, measured = true)
        // The first time the rows there get their heights, and the one that the upper edge cuts moves the offset.
        repeat(2) {
            list.scrollToDp(0f, 325f)
            host.flushPendingListUpdates()
        }
        assertEquals("SETUP", 325f, list.currentScrollOffsetDp().second, 1f)
        check("a list in the middle of its data") { host.flushPendingListUpdates() }
    }

    @Test fun aPageWithTwoLists() = checkLists("two lists", 2, measured = false)

    @Test fun aPageWithAListThatMeasuresItsRows() = checkLists("one list that measures its rows", 1, measured = true)

    /** The rows where the list goes to have no heights yet, so the scroll of the app is not over in any of the commits. */
    @Test
    fun aPageWithAListThatIsOnItsWayToARow() {
        val host = host(Robolectric.buildActivity(Activity::class.java).setup().get())
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slots = List(8) { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        host.setHandlers(list, 7L, HANDLER_SCROLL)
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 20, 50f, false)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        host.flushPendingListUpdates()
        list.applyScrollToIndex(1, 19, false)
        host.flushPendingListUpdates()
        check("one list on its way to a row") { host.flushPendingListUpdates() }
        repeat(3) {
            for (slot in slots) host.setFrame(slot, 0f, 0f, 300f, 60f)
            host.flushPendingListUpdates()
        }
        val end = list.metrics.maxScrollDp()
        assertTrue("SETUP: the rows there are higher than their estimate, $end", end > 830f)
        assertEquals("SETUP: it was still on its way", end, list.currentScrollOffsetDp().second, 1f)
    }

    /**
     * Bytes of a commit that brings another height for a row in view. The rows next to it never get one, so the scroll of
     * the app is not over in any of the commits, and each one asks for a look in a new turn. A list without a goal posts
     * a kept object instead, because Robolectric makes objects for a post. Few turns: the compiler that comes after many
     * takes a short-lived object out, which Android's need not do.
     */
    private fun bytesOfNewHeights(toARow: Boolean): Long {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        activity.setContentView(root, ViewGroup.LayoutParams(400, 500))
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        root.pageScrollView.applyFrame(0, 0, 400, 500)
        val host = root.host
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        root.pageScrollView.addView(list)
        val slots = List(8) { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 20, 50f, false)
        host.setFrame(list, 40f, 120f, 300f, 200f)
        host.flushPendingListUpdates()
        if (toARow) list.applyScrollToIndex(1, 10, false) else list.scrollToDp(0f, 500f)
        host.flushPendingListUpdates()
        main.idle()
        assertTrue("SETUP: the list is in the window", list.isAttachedToWindow)
        val slot = slots[slots.indices.first { list.boundRowForSlotForTest(it) == 12 }]
        val look = Runnable {}
        fun commits(): Long {
            var bytes = 0L
            for (i in 1..100) {
                val start = bean.currentThreadAllocatedBytes
                host.setFrame(slot, 0f, 0f, 300f, if (i % 2 == 1) 62f else 60f)
                host.flushPendingListUpdates()
                if (!toARow) list.post(look)
                bytes += bean.currentThreadAllocatedBytes - start
                main.idle()
            }
            return bytes
        }
        repeat(3) { commits() }
        val lowest = (1..5).minOf { commits() }
        assertEquals("SETUP: the list took the height", 60f, list.metrics.rowExtentDp(12), 0f)
        assertEquals("SETUP: the list is at the row", 500f, list.currentScrollOffsetDp().second, 1f)
        val asked = coreListGoals.questions
        host.setFrame(slot, 0f, 0f, 300f, 62f)
        host.flushPendingListUpdates()
        main.idle()
        assertEquals("SETUP: the scroll of the app is not over", toARow, coreListGoals.questions > asked)
        return lowest
    }

    /** A new height makes objects in every list, for its row and for the layout. A scroll that is not over adds none. */
    @Test
    fun newHeightsInAListThatIsOnItsWayToARow() {
        val without = bytesOfNewHeights(toARow = false)
        val onItsWay = bytesOfNewHeights(toARow = true)
        println("bytes of 100 commits with a new height: $without without a goal, $onItsWay with one")
        assertTrue("bytes of 100 commits: $onItsWay with a goal, $without without one", onItsWay <= without)
    }

    @Test
    fun aTabBarOverTheNavigationStrip() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        try {
            val bar = BakeTabBarView(activity)
            bar.setBackgroundColor(Color.argb(128, 0, 0, 0))
            root.addView(bar)
            root.layout(0, 0, 400, 800)
            root.windowSafeBottomPx = 48
            root.pinnedTabBar = bar
            root.layoutRootChildren(400, 800)
            val expected = Color.rgb(127, 127, 127)
            assertEquals("SETUP: half black over white", expected, root.bottomBarColor(Color.WHITE))
            check("navigation color on every commit") {
                check(root.bottomBarColor(Color.WHITE) == expected)
            }
        } finally {
            root.destroy()
        }
    }

    @Test
    fun aSheetOverTheNavigationStrip() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val window = BakeView(activity)
        val modal = BakeModalView(activity)
        val wrapper = BakeView(activity)
        val sheet = BakeView(activity)
        window.addView(modal)
        modal.addView(wrapper)
        wrapper.addView(sheet)
        window.applyFrame(0, 0, 400, 800)
        modal.applyFrame(0, 0, 400, 800)
        wrapper.applyFrame(0, 0, 400, 800)
        sheet.applyFrame(0, 600, 400, 800)
        sheet.applyVisual(Color.WHITE, 20f, 20f, 0f, 0f, 0f, 0, 1f, true, 0f)
        val state = ModalOverlayState().apply {
            container = window
            lastInsetBottom = 48f
            hoistedModals.add(HoistedOverlayRecord(modal, null, -1, 0, 0f, 0f, 400f, 800f, true, true, true))
        }
        check("sheet contrast on every draw") {
            val color = state.bottomStripColor(1f)
            check(color == Color.WHITE)
            check(BakeBarIcons.withNavigation(BakeBarIcons.WHITE, color) == android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
        }
        var writes = 0
        val watch = ModalStripWatch(state, 1f) { writes++ }
        val observer = window.viewTreeObserver
        watch.start(observer)
        repeat(2_000) { observer.dispatchOnPreDraw() }
        val before = bean.currentThreadAllocatedBytes
        repeat(200) { observer.dispatchOnPreDraw() }
        val allocated = bean.currentThreadAllocatedBytes - before
        watch.stop()
        assertEquals("bytes for 200 drawn frames", 0L, allocated)
        assertEquals("the first frame alone changes the icons", 1, writes)
    }

    /** The core sends padding and border with each change of the config, and most often they are the same. */
    @Test fun aListThatGetsItsPaddingAgain() {
        val list = BakeRecyclerList(Robolectric.buildActivity(Activity::class.java).setup().get())
        val edges = BakeListEdges(10f, 20f, 30f, 40f, 2f, 2f, 2f, 2f)
        list.setListEdges(edges)
        check("the same padding") {
            list.queueListEdges(edges)
            list.flushPendingUpdates()
        }
    }

    private fun checkActionBar(name: String, activity: Activity, shows: Boolean) {
        activity.actionBar?.hide()
        check(name, android = { check(activity.actionBar?.isShowing != true) }) { check(hasHostActionBar(activity) == shows) }
    }

    private fun appCompat(bar: NamedBar?) =
        Robolectric.buildActivity(NamedBarActivity::class.java).setup().get().also { it.bar = bar }

    @Test fun anAppWithoutAppCompat() =
        checkActionBar("no AppCompat", Robolectric.buildActivity(FragmentActivity::class.java).setup().get(), shows = false)

    @Test fun anAppCompatAppWithoutABar() = checkActionBar("AppCompat, no bar", appCompat(null), shows = false)

    @Test fun anAppCompatAppWithAHiddenBar() =
        checkActionBar("AppCompat, a hidden bar", appCompat(NamedBar().also { it.shows = false }), shows = false)

    @Test fun anAppCompatAppWithABar() = checkActionBar("AppCompat, a bar", appCompat(NamedBar()), shows = true)
}
