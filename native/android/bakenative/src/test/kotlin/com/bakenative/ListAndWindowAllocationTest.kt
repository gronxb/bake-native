package com.bakenative

import android.app.Activity
import android.graphics.Color
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * What the host asks after each commit and in each frame makes no object: whether a list has a row of a new size, and
 * whether the app shows an action bar. CommitAllocationDeviceTest counts the whole commit on a device.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ListAndWindowAllocationTest {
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
    private fun addList(host: BakeViewHost, measured: Boolean) {
        val list = host.createView(VIEW_KIND_LIST) as BakeRecyclerList
        val slots = List(8) { i -> host.createView(VIEW_KIND_VIEW).also { host.insertChild(list, it, i) } }
        host.setHandlers(list, 7L, HANDLER_SCROLL)
        if (measured) host.setListFlags(list, LIST_FLAG_DYNAMIC_HEIGHT)
        host.setListConfig(list, 20, 50f, false)
        host.setFrame(list, 0f, 0f, 300f, 200f)
        if (measured) for (slot in slots) host.setFrame(slot, 0f, 0f, 300f, 60f)
        assertTrue("SETUP: rows on the screen", slots.indices.count { list.boundRowForSlotForTest(it) >= 0 } >= 4)
        assertEquals("SETUP: the size of a row", if (measured) 60f else 50f, list.metrics.rowExtentDp(0), 0f)
    }

    private fun checkLists(name: String, count: Int, measured: Boolean) {
        val host = host(Robolectric.buildActivity(Activity::class.java).setup().get())
        repeat(count) { addList(host, measured) }
        host.flushPendingListUpdates()
        check(name) { host.flushPendingListUpdates() }
    }

    @Test fun aPageWithAList() = checkLists("one list", 1, measured = false)

    @Test fun aPageWithTwoLists() = checkLists("two lists", 2, measured = false)

    @Test fun aPageWithAListThatMeasuresItsRows() = checkLists("one list that measures its rows", 1, measured = true)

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
