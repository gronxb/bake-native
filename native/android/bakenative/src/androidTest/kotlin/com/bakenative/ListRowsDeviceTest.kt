package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Debug
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * How the changes of a List's rows come from JavaScript through the core to the list (docs/design/list-place).
 * The root is offset and smaller than the window. Needs the JNI libraries.
 */
class ListRowsDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun list(view: View): BakeRecyclerList? =
        view as? BakeRecyclerList
            ?: (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { list(g.getChildAt(it)) } }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        instrumentation.waitForIdleSync()
        return result!!.getOrThrow()
    }

    private fun page(rows: Int, test: (BakeNativeRootView) -> Unit) {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val root = main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            val dp = activity.resources.displayMetrics.density
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (300 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            BakeNativeRootView(activity).also {
                parent.addView(it, size)
                it.loadBundle(null, js(rows).toByteArray(), 280f, 300f)
                it.hydrate()
            }
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        try {
            test(root)
        } finally {
            main {
                root.destroy()
                activity.finish()
            }
        }
    }

    private fun BakeNativeRootView.send(name: String) = main { sendHostEventValue(name, null) }

    /** The first row is 88 high, the others have the 48 of the estimate: whole pixels also at a density of 2.625. */
    private fun setup(root: BakeNativeRootView): BakeRecyclerList {
        val list = main { checkNotNull(list(root)) }
        assertEquals("SETUP: rows and the measured first one", 40 to 88f, main { list.metrics.itemCount to list.metrics.rowExtentDp(0) })
        main { list.scrollToDp(0f, 265f) }
        assertEquals("SETUP: scrolled", 265f, main { list.currentScrollOffsetDp().second }, 0.5f)
        return list
    }

    @Test
    fun twoChangesInOneEventBothCount() = page(40) { root ->
        val list = setup(root)
        root.send("addTwice")
        assertEquals("both changes are applied", 2, main { list.appliedRows })
        assertEquals(45, main { list.metrics.itemCount })
        assertEquals("the height went with its row", 88f, main { list.metrics.rowExtentDp(5) }, 0.5f)
        assertEquals("the new first row has the estimate", 48f, main { list.metrics.rowExtentDp(0) }, 0.5f)
        assertEquals("five rows of 48 came above", 265f + 240f, main { list.currentScrollOffsetDp().second }, 0.5f)

        root.send("addOne")
        assertEquals("a later change counts once", 265f + 288f, main { list.currentScrollOffsetDp().second }, 0.5f)
        assertEquals(88f, main { list.metrics.rowExtentDp(6) }, 0.5f)
    }

    /** JavaScript scrolls and then adds two rows in one event, before the first frame of the scroll. */
    @Test
    fun rowsThatComeAfterAScrollInOneEventDoNotChangeItsRow() {
        for (event in listOf("scrollThenAdd", "glideThenAdd")) page(40) { root ->
            val list = main { checkNotNull(list(root)) }
            root.send(event)
            assertEquals(42, main { list.metrics.itemCount })
            fun left() = main { list.metrics.rowTopDp(22) - list.currentScrollOffsetDp().second }
            val end = SystemClock.uptimeMillis() + 5000
            while (abs(left()) > 0.5f && SystemClock.uptimeMillis() < end) SystemClock.sleep(16)
            SystemClock.sleep(200)
            assertEquals("$event: row 20 is row 22 now", 0f, left(), 0.5f)
        }
    }

    @Test
    fun aViewThatIsMadeAgainTakesNoOldChange() = page(40) { root ->
        val old = setup(root)
        root.send("addTwice")
        root.send("makeAgain")
        val list = main { checkNotNull(list(root)) }
        assertNotSame("SETUP: another view", old, list)
        repeat(3) {
            assertEquals(45, main { list.metrics.itemCount })
            assertEquals("nothing moves: row 5 is the first one", 240f, main { list.currentScrollOffsetDp().second }, 0.5f)
            assertEquals("no old change was applied", 0, main { list.appliedRows })
            SystemClock.sleep(50)
        }
        root.send("addOne")
        assertEquals("the next change counts", 240f + 48f, main { list.currentScrollOffsetDp().second }, 0.5f)
        assertEquals(46, main { list.metrics.itemCount })
    }

    /** Rows above 127, where a boxed row number would be an object. The way back down over rows it has seen costs the same. */
    @Test
    @Suppress("DEPRECATION")
    fun theFirstLookAtRowsAsHighAsTheEstimateAllocatesNothing() = page(2000) { root ->
        val list = main { checkNotNull(list(root)) }
        val step = main { Math.round(48 * root.resources.displayMetrics.density) }
        fun walk(rows: Int, by: Int) = main {
            Debug.resetThreadAllocSize()
            Debug.startAllocCounting()
            try {
                repeat(rows) { list.scrollBy(0, by) }
            } finally {
                Debug.stopAllocCounting()
            }
            Debug.getThreadAllocSize()
        }
        walk(500, step)
        walk(200, -step)
        walk(200, step)
        assertTrue("SETUP: seen", main { list.metrics.isMeasured(500) })
        assertTrue("SETUP: not seen", main { (520..700).none { list.metrics.isMeasured(it) } })
        val first = walk(200, step)
        assertTrue("SETUP: seen now", main { (520..690).all { list.metrics.isMeasured(it) } })
        walk(200, -step)
        val again = walk(200, step)
        assertEquals("bytes for 200 new rows, against the same rows seen before", again, first)
    }

    private companion object {
        fun js(rows: Int) = """
            var root = __bn.root(), page = __bn.create(0), list = null, slots = [], count = $rows, high = 0;
            __bn.attr(page, "style", "width: 280px; height: 300px");
            function heightOf(row) { return row === high ? 88 : 48; }
            function make(changes) {
              list = __bn.create(4);
              slots = [];
              __bn.style(list, 3, 200, 0);
              __bn.style(list, 4, 200, 0);
              __bn.style(list, 110, count, 0);
              __bn.style(list, 111, 48, 0);
              __bn.style(list, 113, 1, 0);
              __bn.handlers(list, 2);
              if (changes) __bn.attr(list, "data-bake-list-rows", changes);
              for (var i = 0; i < 10; i++) {
                var slot = __bn.create(0);
                __bn.style(slot, 3, 200, 0);
                __bn.style(slot, 4, heightOf(i), 0);
                __bn.insert(list, slot, null);
                slots.push(slot);
              }
              __bn.insert(page, list, null);
            }
            make(null);
            __bn.insert(root, page, null);
            globalThis.__bnDispatch = function (key, type, payload) {
              if (type !== "bind") return 0;
              var slot = Math.floor(payload / 16777216);
              __bn.style(slots[slot], 4, heightOf(payload - slot * 16777216), 0);
              __bn.commit();
              return 0;
            };
            function change(added, changes) {
              count += added;
              high += added;
              __bn.attr(list, "data-bake-list-rows", changes);
              __bn.style(list, 110, count, 0);
              __bn.commit();
            }
            globalThis.__bnHostEvent = function (name) {
              if (name === "addTwice") {
                change(2, "1:0:0:2");
                change(3, "1:0:0:2;2:0:0:3");
              } else if (name === "addOne") {
                change(1, "1:0:0:2;2:0:0:3;3:0:0:1");
              } else if (name === "scrollThenAdd" || name === "glideThenAdd") {
                __bn.attr(list, "data-bake-scroll-index", name === "glideThenAdd" ? "1:20:1:0" : "1:20:0:0");
                __bn.commit();
                change(2, "1:0:0:2");
              } else if (name === "makeAgain") {
                high = 0;
                __bn.remove(page, list);
                make("1:0:0:2;2:0:0:3");
                __bn.attr(list, "data-bake-scroll-index", "1:5:0");
                __bn.commit();
              }
            };
            __bn.commit();
        """.trimIndent()
    }
}
