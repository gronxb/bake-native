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
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * After a commit or a window change a scroll offset lies between 0 and content minus box, and the app hears of a new one
 * once. In a root that is smaller than the window and not at its corner. The numbers are those of `scroll_limit.rs` in
 * bake-core and of `ScrollLimitTests` on iOS, and what a fling does was measured in Chromium 159. Needs the JNI libraries.
 */
class ScrollLimitDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView
    private var dp = 1f

    /** The offsets that the page heard of, dp. */
    private val heard = mutableListOf<Int>()

    @Before
    fun openWindow() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        dp = activity.resources.displayMetrics.density
    }

    @After
    fun closeWindow() = main {
        if (::root.isInitialized) root.destroy()
        activity.finish()
    }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun px(value: Int) = (value * dp).roundToInt()

    private fun <T : View> find(view: View, matches: (View) -> T?): T? =
        matches(view) ?: (view as? ViewGroup)?.let { group ->
            (0 until group.childCount).firstNotNullOfOrNull { find(group.getChildAt(it), matches) }
        }

    private fun scrollView(): BakeScroll =
        checkNotNull(find(root) { view -> (view as? BakeScroll)?.takeIf { it !== root.pageScrollView } }) { "no scroll view" }

    /** [change] is what the press of the button does. */
    private fun show(page: String, change: String, height: Int = 460) {
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            root.registerModule("Heard") { _, args -> heard += Regex("-?\\d+").find(args.toString())!!.value.toInt(); "" }
            val place = FrameLayout.LayoutParams(px(WIDTH), px(height))
            place.leftMargin = px(24)
            place.topMargin = px(100)
            parent.addView(root, place)
            root.loadBundle(null, (START + page + "\nfunction change() { $change }\n__bn.commit();").toByteArray(), WIDTH.toFloat(), height.toFloat())
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    private fun press() {
        val button = checkNotNull(find(root) { view -> view.takeIf { it.hasOnClickListeners() } }) { "no button" }
        assertTrue(button.performClick())
    }

    private fun top(view: View): Int = IntArray(2).also(view::getLocationOnScreen)[1]

    /** Scrolls [scroll] to its end at [from] dp, does [change] in one call, and compares later: the offset is [to] px. */
    private fun assertMoves(what: String, scroll: BakeScroll, from: Int, to: Int, change: () -> Unit) {
        main {
            scroll.scrollToDp(0f, 10_000f, animated = false)
            assertEquals("SETUP, $what: the end", px(from), scroll.scrollY)
            heard.clear()
            change()
        }
        SystemClock.sleep(300)
        main { assertEquals(what, to, scroll.scrollY) }
    }

    private fun aChangeInOneCommit(what: String, change: String, to: Int) {
        heard.clear()
        show(LINES, change)
        val scroll = scrollView()
        lateinit var sticky: View
        var place = 0
        main { sticky = checkNotNull(find(scroll) { view -> view.takeIf { abs(it.width - px(STICKY)) <= 1 } }) }
        assertMoves(what, scroll, from = 150, to = px(to)) {
            press()
            assertEquals("$what, right after the commit", px(to), scroll.scrollY)
            place = top(sticky) - top(scroll)
        }
        assertEquals("$what: the app hears it once", listOf(to), heard)
        assertTrue("$what: the sticky line is at the start of the box in the same commit, not at $place px", abs(place) <= 1)
        main { root.destroy() }
    }

    @Test
    fun aTallerBoxAndShorterContentMoveTheOffsetToTheNewEnd() = everyCase(
        listOf(
            Triple("the box from 150 to 450 dp", "box(450);", 0),
            Triple("the box from 150 to 250 dp", "box(250);", 50),
            Triple("two of six lines leave", "__bn.remove(scroll, lines[4]); __bn.remove(scroll, lines[5]);", 50),
        ),
    ) { (what, change, to) -> aChangeInOneCommit(what, "$change __bn.commit();", to) }

    /** The same on the other axis: a row of 300 dp in a box of 150 dp, at its end. */
    @Test
    fun aWiderBoxAndNarrowerContentMoveARowToItsNewEnd() = everyCase(
        listOf(
            Triple("the box from 150 to 200 dp", "box(200);", 100),
            Triple("two of six cells leave", "__bn.remove(scroll, lines[4]); __bn.remove(scroll, lines[5]);", 50),
            Triple("four of six cells leave", "for (var i = 2; i < 6; i++) __bn.remove(scroll, lines[i]);", 0),
        ),
    ) { (what, change, to) ->
        heard.clear()
        show(ROW, "$change __bn.commit();")
        val scroll = scrollView()
        main {
            scroll.scrollToDp(10_000f, 0f, animated = false)
            assertEquals("SETUP, $what: the end", px(150), scroll.scrollX)
            heard.clear()
            press()
            assertEquals("$what, right after the commit", px(to), scroll.scrollX)
        }
        SystemClock.sleep(300)
        main { assertEquals(what, px(to), scroll.scrollX) }
        assertEquals("$what: the app hears it once", listOf(to), heard)
        main { root.destroy() }
    }

    @Test
    fun anOffsetThatIsStillInsideStays() {
        show(LINES, "box(100); __bn.commit();")
        assertMoves("the box from 150 to 100 dp", scrollView(), from = 150, to = px(150)) { press() }
        assertEquals("the app hears nothing", emptyList<Int>(), heard)
    }

    @Test
    fun aPageInATallerRootAndAShorterPageEndAtTheNewEnd() = everyCase(listOf("the root from 150 to 250 dp", "two of six lines leave")) { what ->
        show(PAGE, "__bn.remove(page, lines[4]); __bn.remove(page, lines[5]); __bn.commit();", height = 150)
        val taller = what.startsWith("the root")
        // The root has whole pixels, so its end is that of its pixels: 788 of 300 dp minus 656 of 250 dp at 2.625.
        assertMoves(what, root.pageScrollView, from = 150, to = if (taller) px(300) - px(250) else px(200) - px(150)) {
            if (taller) root.layoutParams = root.layoutParams.apply { height = px(250) } else press()
        }
        assertEquals("$what: the app hears it once", listOf(50), heard)
        main { root.destroy() }
    }

    /** A finger that moves by 160 dp in 64 ms and leaves. The events carry these times, so a slow device flings as fast. */
    private fun fling(scroll: BakeScroll, down: Boolean) {
        val at = IntArray(2)
        main { root.getLocationInWindow(at) }
        val start = SystemClock.uptimeMillis()
        fun touch(action: Int, moved: Int, after: Long) {
            val y = if (down) 60 + moved else 260 - moved
            main {
                val event = MotionEvent.obtain(start, start + after, action, (at[0] + px(100)).toFloat(), (at[1] + px(y)).toFloat(), 0)
                activity.window.decorView.dispatchTouchEvent(event)
                event.recycle()
            }
        }
        touch(MotionEvent.ACTION_DOWN, 0, 0)
        for (step in 1..8) {
            SystemClock.sleep(8)
            touch(MotionEvent.ACTION_MOVE, step * 20, step * 8L)
        }
        touch(MotionEvent.ACTION_UP, 160, 64)
        SystemClock.sleep(60)
        main { assertTrue("SETUP: the content coasts", scroll.coaster.coasts) }
    }

    @Test
    fun aFlingAwayFromTheNewEndGoesOnAndOneIntoItStops() = everyCase(listOf(true, false)) { toTheStart ->
        val what = if (toTheStart) "a fling to the start" else "a fling to the end"
        show(LONG, "content(1500); __bn.commit();")
        val scroll = scrollView()
        // A box of 300 dp: the limit goes from 5700 to 1200 dp.
        main { scroll.scrollToDp(0f, if (toTheStart) 5000f else 2000f, animated = false) }
        fling(scroll, down = toTheStart)
        main {
            assertTrue("SETUP, $what: ${scroll.scrollY} is past the new end", scroll.scrollY > px(1200))
            press()
            assertEquals("$what, right after the commit", px(1200), scroll.scrollY)
            assertEquals("$what goes on", toTheStart, scroll.coaster.coasts)
        }
        SystemClock.sleep(400)
        main {
            if (toTheStart) assertTrue("$what went on from 1200 dp, and is at ${scroll.scrollY / dp}", scroll.scrollY < px(1190))
            else assertEquals("$what is over", px(1200), scroll.scrollY)
            root.destroy()
        }
    }

    /** From 5000 dp, and the limit goes to 1200 dp before the first frame of the animation. */
    @Test
    fun anAnimatedScrollGoesOnToATargetThatStillExists() = everyCase(listOf(0 to 0, 800 to 800, 3000 to 1200)) { (target, end) ->
        show(LONG, "content(1500); __bn.commit();")
        val scroll = scrollView()
        main {
            scroll.scrollToDp(0f, 5000f, animated = false)
            scroll.scrollToDp(0f, target.toFloat(), animated = true)
            press()
            assertEquals("to $target dp, right after the commit", px(1200), scroll.scrollY)
        }
        SystemClock.sleep(600)
        main {
            assertEquals("to $target dp", px(end), scroll.scrollY)
            root.destroy()
        }
    }

    private companion object {
        const val WIDTH = 240
        const val STICKY = 130

        const val START = """
            var VIEW = 0, SCROLL = 3, PRESS = 1, lines = [];
            // The hosts send this event for a scroll view inside the page too.
            var ofThePage = false;
            function node(parent, kind, style) {
              var made = __bn.create(kind);
              __bn.attr(made, "style", style);
              __bn.insert(parent, made, null);
              return made;
            }
            __bnDispatch = function (key, type, payload, extra) {
              if (type === "scroll") __bn.invokeModule("Heard", "save", [Math.round(extra.y)]);
              if (type === "press") change();
              return 0;
            };
            __bnHostEvent = function (name, value) {
              if (name === "scroll" && ofThePage) __bn.invokeModule("Heard", "save", [Math.round(value.y)]);
            };
            var button = node(__bn.root(), VIEW, "position: absolute; right: 0; top: 0; width: 20px; height: 20px");
            __bn.handlers(button, PRESS);
        """

        /** A scroll view of 150 dp with six lines of 50 dp, the first one sticky. */
        const val LINES = """
            var scroll = node(__bn.root(), SCROLL, "");
            __bn.handlers(scroll, $HANDLER_SCROLL);
            function box(height) { __bn.attr(scroll, "style", "position: relative; width: 200px; flex-shrink: 0; height: " + height + "px"); }
            box(150);
            for (var i = 0; i < 6; i++)
              lines.push(node(scroll, VIEW, (i ? "" : "position: sticky; top: 0; width: ${STICKY}px; ") + "flex-shrink: 0; height: 50px"));
        """

        /** Six cells of 50 dp beside each other. The app hears `x`. */
        const val ROW = """
            var scroll = node(__bn.root(), SCROLL, "");
            __bn.handlers(scroll, $HANDLER_SCROLL);
            __bnDispatch = function (key, type, payload, extra) {
              if (type === "scroll") __bn.invokeModule("Heard", "save", [Math.round(extra.x)]);
              if (type === "press") change();
              return 0;
            };
            function box(width) { __bn.attr(scroll, "style", "position: relative; flex-direction: row; height: 60px; flex-shrink: 0; width: " + width + "px"); }
            box(150);
            for (var i = 0; i < 6; i++) lines.push(node(scroll, VIEW, "flex-shrink: 0; width: 50px; height: 50px"));
        """

        /** The same six lines in the page itself. */
        const val PAGE = """
            ofThePage = true;
            var page = node(__bn.root(), VIEW, "flex-shrink: 0");
            for (var i = 0; i < 6; i++) lines.push(node(page, VIEW, "flex-shrink: 0; height: 50px"));
        """

        const val LONG = """
            var scroll = node(__bn.root(), SCROLL, "position: relative; width: 200px; flex-shrink: 0; height: 300px");
            var long = node(scroll, VIEW, "");
            function content(height) { __bn.attr(long, "style", "flex-shrink: 0; height: " + height + "px"); }
            content(6000);
        """
    }
}
