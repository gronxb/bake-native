package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `ListInScrollingPageTest` with a finger on a device (#1107): JavaScript commits a list into a page that is 8 dp higher
 * than its root, and the finger swipes over the list through the window. The root is smaller than the window and not at
 * its corner. Needs the JNI libraries.
 */
class ListInPageSwipeDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val density = activity.resources.displayMetrics.density
    private lateinit var root: BakeNativeRootView
    private lateinit var list: BakeRecyclerList

    private fun px(dp: Int) = (dp * density).roundToInt()

    private fun <T> main(read: () -> T): T {
        var answer: Result<T>? = null
        instrumentation.runOnMainSync { answer = runCatching(read) }
        return answer!!.getOrThrow()
    }

    private fun settle(ms: Long) {
        SystemClock.sleep(ms)
        instrumentation.waitForIdleSync()
    }

    @After
    fun finish() = main {
        root.destroy()
        activity.finish()
    }

    private fun listIn(view: View): BakeRecyclerList? =
        view as? BakeRecyclerList
            ?: (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { listIn(g.getChildAt(it)) } }

    private fun show(rows: Int) {
        main {
            val window = FrameLayout(activity)
            activity.setContentView(window)
            root = BakeNativeRootView(activity)
            window.addView(root, FrameLayout.LayoutParams(px(WIDTH), px(HEIGHT)).apply {
                leftMargin = px(24)
                topMargin = px(120)
            })
            root.loadBundle(null, page(rows).toByteArray(), WIDTH.toFloat(), HEIGHT.toFloat())
            root.hydrate()
        }
        settle(500)
        main {
            list = checkNotNull(listIn(root)) { "SETUP: the page has a list" }
            assertEquals("SETUP: the height of the list", px(HEIGHT), list.height)
            assertTrue("SETUP: the list can scroll", list.canScrollVertically(1))
            assertTrue("SETUP: the page can scroll", root.pageScrollView.canScrollVertically(1))
            assertEquals("SETUP: both are at their start", 0 to 0, positions())
        }
    }

    /** Where the list and the page are, px. */
    private fun positions() = list.computeVerticalScrollOffset() to root.pageScrollView.scrollY

    private fun send(downTime: Long, action: Int, x: Float, y: Float) {
        val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
        try { instrumentation.sendPointerSync(event) } finally { event.recycle() }
    }

    /** A finger goes up by [SWIPE] dp over the list and rests before it lifts, so nothing coasts. The places after it. */
    private fun swipeUp(name: String): Pair<Int, Int> {
        val at = IntArray(2)
        main { root.getLocationOnScreen(at) }
        val x = at[0] + px(WIDTH) / 2f
        val y = at[1] + px(HEIGHT) * 0.85f
        val far = px(SWIPE)
        val downTime = SystemClock.uptimeMillis()
        send(downTime, MotionEvent.ACTION_DOWN, x, y)
        for (i in 1..12) { SystemClock.sleep(16); send(downTime, MotionEvent.ACTION_MOVE, x, y - far * i / 12f) }
        repeat(5) { SystemClock.sleep(50); send(downTime, MotionEvent.ACTION_MOVE, x, y - far) }
        send(downTime, MotionEvent.ACTION_UP, x, y - far)
        settle(400)
        return main { positions() }.also { (listAt, pageAt) ->
            Log.i("ListInPageSwipe", "$name: the list is at $listAt px, the page at $pageAt px, $density px in a dp")
        }
    }

    /**
     * How far one swipe moves a scroller, px. The finger goes [SWIPE] dp, and a scroller follows it from Android's touch
     * slop on. With 2.625 px in a dp and a slop of 8 dp: 525 - 21 = 504.
     */
    private fun swipe() = px(SWIPE) - ViewConfiguration.get(activity).scaledTouchSlop

    /** Swipes twice, whatever the first swipe does, and compares the places of the list and the page after each. */
    private fun assertTwoSwipes(name: String, vararg expected: Pair<Int, Int>) {
        val places = List(2) { swipeUp("$name, swipe ${it + 1}") }
        assertEquals("$name: (list, page) in px after each swipe", expected.toList(), places)
    }

    @Test
    fun twoSwipesMoveTheListAndNotThePage() {
        show(rows = 100)
        assertTwoSwipes("long list", swipe() to 0, 2 * swipe() to 0)
    }

    @Test
    fun theSwipeAfterTheEndOfTheListMovesThePage() {
        show(rows = 7)
        // Each box is on whole pixels: 7 rows of 60 dp in a list of 300 dp leave 7 * 158 - 788 = 318 px.
        val left = 7 * px(ROW) - px(HEIGHT)
        assertTrue("SETUP: one swipe of ${swipe()} px reaches the end of the list, $left px away", swipe() > left)
        // The page is 308 dp high in a root of 300 dp: 809 - 788 = 21 px, also less than a swipe.
        assertTwoSwipes("short list", left to 0, left to px(HEIGHT + MORE) - px(HEIGHT))
    }

    private companion object {
        const val WIDTH = 280
        const val HEIGHT = 300
        const val ROW = 60
        const val SWIPE = 200

        /** How much higher than the root the page is, dp. */
        const val MORE = 8

        /** Kind 4 is a list. Its keys: 110 the number of rows, 111 their height. Handler 2 is a scroll. */
        fun page(rows: Int) = """
            var page = __bn.create(0), list = __bn.create(4), labels = [];
            __bn.attr(page, "style", "width: ${WIDTH}px; height: ${HEIGHT + MORE}px; flex-shrink: 0");
            __bn.style(list, 3, $WIDTH, 0);
            __bn.style(list, 4, $HEIGHT, 0);
            __bn.style(list, 110, $rows, 0);
            __bn.style(list, 111, $ROW, 0);
            __bn.handlers(list, 2);
            for (var i = 0; i < 12; i++) {
              var slot = __bn.create(0), label = __bn.create(1);
              __bn.style(slot, 3, $WIDTH, 0);
              __bn.style(slot, 4, $ROW, 0);
              __bn.text(label, "-");
              __bn.insert(slot, label, null);
              __bn.insert(list, slot, null);
              labels.push(label);
            }
            __bn.insert(page, list, null);
            __bn.insert(__bn.root(), page, null);
            var listKey = __bn.key(list);
            globalThis.__bnDispatch = function (key, type, payload) {
              if (key !== listKey || type !== "bind") return 0;
              var slot = Math.floor(payload / 16777216);
              __bn.text(labels[slot], "row " + (payload - slot * 16777216));
              __bn.commit();
              return 0;
            };
            __bn.commit();
        """.trimIndent()
    }
}
