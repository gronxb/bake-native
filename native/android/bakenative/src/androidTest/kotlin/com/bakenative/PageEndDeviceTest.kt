package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import kotlin.math.roundToInt

/**
 * The page ends where the core says, with the margin of `body` below the last line: by a finger, by the app and for
 * accessibility. In a root that is smaller than the window and not at its corner. The numbers are from Chromium
 * 159.0.8154.6: six lines of 50 px and 100 px of margin in a window of 150 px end at 250. Needs the JNI libraries.
 */
class PageEndDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView
    private var dp = 1f

    @Before
    fun openPage() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        dp = activity.resources.displayMetrics.density
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            val place = FrameLayout.LayoutParams(px(WIDTH), px(HEIGHT))
            place.leftMargin = px(24)
            place.topMargin = px(100)
            parent.addView(root, place)
            root.loadBundle(null, PAGE.toByteArray(), WIDTH.toFloat(), HEIGHT.toFloat())
            root.hydrate()
        }
        settle()
    }

    @After
    fun closeWindow() = main {
        if (::root.isInitialized) root.destroy()
        activity.finish()
    }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun px(value: Int) = (value * dp).roundToInt()

    private fun settle() {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    private fun button(view: View): View? =
        view.takeIf { it.hasOnClickListeners() } ?: (view as? ViewGroup)?.let { group ->
            (0 until group.childCount).firstNotNullOfOrNull { button(group.getChildAt(it)) }
        }

    /** The root has whole pixels, so an end may be one pixel off. */
    private fun assertEnd(what: String, end: Int) = main {
        val page = root.pageScrollView
        page.scrollToDp(0f, 10_000f, animated = false)
        assertEquals("$what, by the app", px(end).toFloat(), page.scrollY.toFloat(), 1f)
        assertTrue("$what: nothing is below the end", !page.canScrollVertically(1))
    }

    @Test
    fun theMarginOfTheBodyBelongsToThePage() = assertEnd("the page", 250)

    @Test
    fun aTallerRootHasItsOwnEnd() {
        main { root.layoutParams = root.layoutParams.apply { height = px(250) } }
        settle()
        assertEnd("the root from 150 to 250 dp", 150)
    }

    @Test
    fun aShorterPageHasItsOwnEnd() {
        main { assertTrue(checkNotNull(button(root)) { "SETUP: no button" }.performClick()) }
        settle()
        assertEnd("two of six lines leave", 150)
    }

    /** From 150 dp, where the last line ends, up by 120 dp. The finger rests before it leaves, so nothing coasts. */
    @Test
    fun aFingerReachesTheEnd() {
        val at = IntArray(2)
        main {
            root.pageScrollView.scrollToDp(0f, 150f, animated = false)
            assertEquals("SETUP: the place before the touch", px(150), root.pageScrollView.scrollY)
            assertTrue("a finger can move on from 150 dp", root.pageScrollView.canScrollVertically(1))
            root.getLocationInWindow(at)
        }
        val start = SystemClock.uptimeMillis()
        fun touch(action: Int, moved: Int, after: Long) = main {
            val event = MotionEvent.obtain(start, start + after, action, (at[0] + px(100)).toFloat(), (at[1] + px(135 - moved)).toFloat(), 0)
            activity.window.decorView.dispatchTouchEvent(event)
            event.recycle()
        }
        touch(MotionEvent.ACTION_DOWN, 0, 0)
        for (step in 1..12) touch(MotionEvent.ACTION_MOVE, step * 10, step * 16L)
        touch(MotionEvent.ACTION_MOVE, 120, 600)
        touch(MotionEvent.ACTION_UP, 120, 616)
        settle()
        main { assertEquals("by a finger", px(250).toFloat(), root.pageScrollView.scrollY.toFloat(), 1f) }
    }

    private companion object {
        const val WIDTH = 240
        const val HEIGHT = 150

        const val PAGE = """
            if (!__bn.stylesheet("body { margin: 0 0 100px }", "app.css")) throw new Error("SETUP: the style sheet was refused");
            var VIEW = 0, PRESS = 1, lines = [];
            function node(parent, style) {
              var made = __bn.create(VIEW);
              __bn.attr(made, "style", style);
              __bn.insert(parent, made, null);
              return made;
            }
            var page = node(__bn.root(), "flex-shrink: 0");
            for (var i = 0; i < 6; i++) lines.push(node(page, "flex-shrink: 0; height: 50px"));
            var button = node(page, "position: absolute; right: 0; top: 0; width: 20px; height: 20px");
            __bn.handlers(button, PRESS);
            __bnDispatch = function (key, type) {
              if (type === "press") { __bn.remove(page, lines[4]); __bn.remove(page, lines[5]); __bn.commit(); }
              return 0;
            };
            __bn.commit();
        """
    }
}
