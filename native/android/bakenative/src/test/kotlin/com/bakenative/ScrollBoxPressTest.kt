package com.bakenative

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer

/**
 * A `View` with `overflow: auto` or `scroll` and an `onPress` is pressed as any other view: on itself and on content
 * without a press of its own. It still scrolls and coasts as a box without a press does.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ScrollBoxPressTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val main = shadowOf(Looper.getMainLooper())
    private val events = mutableListOf<Pair<Long, String>>()
    private val host = BakeViewHost(
        context = activity,
        onDispatchEvent = { node, type, _, _ -> events += node to type },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )
    private val root = BakeView(activity)

    init {
        // Frames follow the test's clock. By default one idle call plays a whole fling to its end.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        activity.setContentView(root)
        root.applyFrame(0, 0, 400, 800)
    }

    /**
     * A box of 300 x 300 at (40, 50), node 1, with [rows] rows of 200 x 100. Row n is node 10 + n, and the rows with an
     * odd number take presses themselves.
     */
    private fun box(rows: Int, mask: Int = HANDLER_PRESS): BakeScroll {
        val box = BakeScroll(activity)
        root.addView(box)
        box.applyFrame(40, 50, 40 + 300, 50 + 300)
        for (n in 0 until rows) {
            val row = BakeView(activity)
            box.addView(row)
            row.applyFrame(0, n * 100, 200, n * 100 + 100)
            host.setHandlers(row, 10L + n, if (n % 2 == 1) HANDLER_PRESS else 0)
        }
        host.setHandlers(box, 1L, mask)
        assertEquals("SETUP: the box can scroll", rows * 100 > 300, box.canScrollVertically(1))
        return box
    }

    private fun touch(vararg path: Pair<Float, Float>) {
        val start = SystemClock.uptimeMillis()
        fun send(action: Int, at: Pair<Float, Float>) {
            val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, at.first, at.second, 0)
            root.dispatchTouchEvent(event)
            event.recycle()
        }
        send(MotionEvent.ACTION_DOWN, path.first())
        for (at in path.drop(1)) {
            main.idleFor(Duration.ofMillis(16))
            send(MotionEvent.ACTION_MOVE, at)
        }
        send(MotionEvent.ACTION_UP, path.last())
        main.idleFor(Duration.ofMillis(50))
    }

    private fun presses(): List<Long> = events.filter { it.second == "press" }.map { it.first }.also { events.clear() }

    @Test
    fun aTapPressesTheBoxAndNotTheChildThatTakesPressesItself() {
        box(rows = 10)
        touch(300f to 80f)
        assertEquals("beside the rows", listOf(1L), presses())
        touch(100f to 80f)
        assertEquals("on a row without a press", listOf(1L), presses())
        touch(100f to 180f)
        assertEquals("on a row with a press", listOf(11L), presses())
    }

    /** Nothing to scroll: the box still takes the press, and not the view around it. */
    @Test
    fun aBoxWithShortContentTakesItsPress() {
        host.setHandlers(root, 5L, HANDLER_PRESS)
        box(rows = 1)
        touch(300f to 80f)
        assertEquals(listOf(1L), presses())
        touch(300f to 700f)
        assertEquals("outside the box", listOf(5L), presses())
    }

    /** The click waits for its turn on the main thread, and a commit can come first. */
    @Test
    fun aCommitBetweenTheLiftAndTheClickDropsIt() {
        val commits = mapOf<String, (BakeScroll) -> Unit>(
            "the box is gone" to { box: BakeScroll -> root.removeView(box) },
            "its press is gone" to { box: BakeScroll -> host.setHandlers(box, 1L, 0) },
            "its view has another node" to { box: BakeScroll -> host.setHandlers(box, 2L, HANDLER_PRESS) },
            "nothing" to { _: BakeScroll -> },
        )
        for ((name, commit) in commits) {
            val box = box(rows = 10)
            val start = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(start, start, action, 300f, 80f, 0)
                root.dispatchTouchEvent(event)
                event.recycle()
            }
            assertEquals("SETUP: the click waits", emptyList<Long>(), presses())
            commit(box)
            main.idleFor(Duration.ofMillis(50))
            assertEquals(name, if (name == "nothing") listOf(1L) else emptyList(), presses())
            root.removeView(box)
        }
    }

    /** From the empty part, from a row without a press and from one with a press. */
    @Test
    fun aDragScrollsAndCoastsAsWithoutAPress() {
        for ((x, y) in listOf(300f to 280f, 100f to 280f, 100f to 180f)) {
            val ends = listOf(0, HANDLER_PRESS).map { mask ->
                val box = box(rows = 100, mask = mask)
                touch(x to y, x to y - 30f, x to y - 60f, x to y - 90f)
                assertEquals("a drag from $x, $y is no press", emptyList<Long>(), presses())
                val lifted = box.scrollY
                main.idleFor(Duration.ofMillis(3_000))
                val end = box.scrollY
                root.removeView(box)
                assertTrue("mask $mask from $x, $y: it coasts from $lifted to $end", end > lifted)
                end
            }
            assertEquals("from $x, $y", ends[0], ends[1])
        }
    }

    /** The page's own scroll view is no box of the app, whatever the core says about its node. */
    @Test
    fun thePageTakesNoPress() {
        val page = box(rows = 10, mask = 0)
        host.rootViewProvider = { page }
        host.setHandlers(page, 1L, HANDLER_PRESS)
        touch(300f to 80f)
        assertEquals(emptyList<Long>(), presses())
    }
}
