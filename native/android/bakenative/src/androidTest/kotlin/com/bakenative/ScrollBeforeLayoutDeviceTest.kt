package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A page scrolls in the event that makes the box or adds its rows. The numbers are those of `scroll_before_layout.rs` in
 * bake-core. In a root that is smaller than the window and not at its corner. Needs the JNI libraries.
 */
class ScrollBeforeLayoutDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView

    @Before
    fun openPage() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            val dp = activity.resources.displayMetrics.density
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            val place = FrameLayout.LayoutParams((280 * dp).toInt(), (300 * dp).toInt())
            place.leftMargin = (24 * dp).toInt()
            place.topMargin = (120 * dp).toInt()
            root = BakeNativeRootView(activity)
            parent.addView(root, place)
            root.loadBundle(null, PAGE.toByteArray(), 280f, 300f)
            root.hydrate()
        }
        settle()
    }

    @After
    fun closePage() = main {
        root.destroy()
        activity.finish()
    }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        instrumentation.waitForIdleSync()
        return result!!.getOrThrow()
    }

    private fun settle() {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    private fun send(event: String) {
        main { root.sendHostEventValue(event, null) }
        settle()
    }

    private inline fun <reified T : View> only(): T = only(T::class.java)

    private fun <T : View> only(type: Class<T>): T {
        val found = ArrayList<T>()
        fun look(view: View) {
            if (type.isInstance(view) && view !== root.pageScrollView) found += checkNotNull(type.cast(view))
            if (view is ViewGroup) for (i in 0 until view.childCount) look(view.getChildAt(i))
        }
        main { look(root) }
        assertEquals("SETUP: one box", 1, found.size)
        return found[0]
    }

    /** What the user sees: the first row on the screen and how far it is above the edge, as one offset in dp. */
    private fun shownOffset(list: BakeRecyclerList) = main {
        val dp = activity.resources.displayMetrics.density
        val first = checkNotNull(list.getChildAt(0)) { "no row on the screen" }
        list.getChildAdapterPosition(first) * 48f - first.top / dp
    }

    private fun assertList(what: String, end: Float) {
        val list = only<BakeRecyclerList>()
        assertTrue("SETUP: rows", main { list.metrics.itemCount } >= 45)
        assertEquals("$what: on the screen", end, shownOffset(list), 0.5f)
        assertEquals("$what: the offset of the list", end, main { list.currentScrollOffsetDp().second }, 0.5f)
    }

    @Test
    fun aNewScrollViewTakesTheScrollOfItsFirstEvent() {
        send("newScroll")
        val scroll = only<BakeScroll>()
        assertEquals(100f, scroll.scrollY / activity.resources.displayMetrics.density, 0.5f)
    }

    @Test
    fun aScrollAfterNewRowsReachesTheNewEnd() {
        send("newScroll")
        send("moreRows")
        val scroll = only<BakeScroll>()
        assertEquals(350f, scroll.scrollY / activity.resources.displayMetrics.density, 0.5f)
    }

    @Test
    fun aNewListTakesTheScrollOfItsFirstEvent() {
        send("newList")
        assertList("no commit before the scroll", 265f)
    }

    /** The core knows the box here. The rows are bound, and their JavaScript commits, before the list has its place. */
    @Test
    fun aNewListTakesAScrollAfterItsFirstCommit() {
        send("newListAndCommit")
        assertList("a commit before the scroll", 265f)
    }

    @Test
    fun aListWithNewRowsReachesItsNewEnd() {
        send("newList")
        send("moreListRows")
        assertList("5 more rows, then to the end", 2200f)
    }

    @Test
    fun aNewListTakesASmoothScrollOfItsFirstEvent() {
        send("newListSmooth")
        SystemClock.sleep(1500)
        assertList("a smooth scroll of a new list", 265f)
    }

    /** `scrollToIndex` reaches the host as an attribute, `scrollTo` as a call. The order of the app counts, not the way. */
    @Test
    fun theLastOfScrollToAndScrollToIndexWins() {
        send("newList")
        send("offsetThenIndex")
        assertList("to 100, then to row 20", 960f)
        send("indexThenOffset")
        assertList("to row 30, then to 100", 100f)
    }

    /** The list is at row 20 and gets a new height in the commit that takes it back to its top. */
    @Test
    fun aScrollToTheTopEndsTheRowOfAnEarlierCommit() {
        send("newList")
        send("indexAlone")
        assertList("to row 20", 960f)
        send("lowerThenTop")
        assertList("199 high, and to the top", 0f)
    }

    private companion object {
        val PAGE = """
            var page = __bn.create(0), box = null, slots = [], count = 0;
            __bn.attr(page, "style", "width: 280px; height: 300px");
            __bn.insert(__bn.root(), page, null);
            function rows(n) {
              for (var i = 0; i < n; i++) {
                var row = __bn.create(0);
                __bn.attr(row, "style", "height: 50px; flex-shrink: 0");
                __bn.insert(box, row, null);
              }
            }
            function list() {
              box = __bn.create(4);
              count = 45;
              __bn.style(box, 3, 200, 0);
              __bn.style(box, 4, 200, 0);
              __bn.style(box, 110, count, 0);
              __bn.style(box, 111, 48, 0);
              __bn.style(box, 113, 1, 0);
              __bn.handlers(box, 2);
              for (var i = 0; i < 10; i++) {
                var slot = __bn.create(0);
                __bn.style(slot, 3, 200, 0);
                __bn.style(slot, 4, 48, 0);
                __bn.insert(box, slot, null);
                slots.push(slot);
              }
              __bn.insert(page, box, null);
            }
            // As the renderers do: a row that is bound renders, and that ends in a commit.
            globalThis.__bnDispatch = function (key, type, payload) {
              if (type !== "bind") return 0;
              __bn.style(slots[Math.floor(payload / 16777216)], 4, 48, 0);
              __bn.commit();
              return 0;
            };
            globalThis.__bnHostEvent = function (name) {
              if (name === "newScroll") {
                box = __bn.create(3);
                __bn.attr(box, "style", "overflow: scroll; width: 200px; height: 150px; flex-shrink: 0");
                __bn.insert(page, box, null);
                rows(6);
                __bn.scrollTo(box, 0, 100, false);
              } else if (name === "moreRows") {
                rows(4);
                __bn.scrollTo(box, 0, 9999, false);
              } else if (name === "newList") {
                list();
                __bn.scrollTo(box, 0, 265, false);
              } else if (name === "newListAndCommit") {
                list();
                __bn.commit();
                __bn.scrollTo(box, 0, 265, false);
              } else if (name === "newListSmooth") {
                list();
                __bn.scrollTo(box, 0, 265, true);
              } else if (name === "offsetThenIndex") {
                __bn.scrollTo(box, 0, 100, false);
                __bn.attr(box, "data-bake-scroll-index", "1:20:0");
              } else if (name === "indexThenOffset") {
                __bn.attr(box, "data-bake-scroll-index", "2:30:0");
                __bn.scrollTo(box, 0, 100, false);
              } else if (name === "indexAlone") {
                __bn.attr(box, "data-bake-scroll-index", "3:20:0");
              } else if (name === "lowerThenTop") {
                __bn.style(box, 4, 199, 0);
                __bn.scrollTo(box, 0, 0, false);
              } else if (name === "moreListRows") {
                count += 5;
                __bn.style(box, 110, count, 0);
                __bn.scrollTo(box, 0, 9999, false);
              } else return;
              __bn.commit();
            };
            __bn.commit();
        """.trimIndent()
    }
}
