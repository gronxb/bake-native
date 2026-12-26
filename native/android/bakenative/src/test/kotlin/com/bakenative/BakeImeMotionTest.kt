package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.ViewGroup
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/** The movement of the keyboard on Android 9 and 10. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeMotionTest {
    private val activity: Activity = visibleActivity().get()
    private val decor = activity.window.decorView as ViewGroup
    private val events = mutableListOf<Pair<String, Int>>()
    private var visibleBottom = 800

    /** Without this one frame runs right after the other and moves the clock, so a movement is over at once. */
    @Before
    fun framesComeWithTheClock() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    private fun root(): BakeNativeRootView {
        val root = try {
            BakeNativeRootView.skipNativeInitForTest = true
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        // The system has nothing else to say here. [BakeImeResizeTest] has a window that is behind.
        root.imeState.below30.layOutAgain = {
            root.reportImeBelow30(it)
            true
        }
        root.imeState.movement.animationsAreOn = { true }
        root.imeState.below30.visibleBottom = VisibleBottom { visibleBottom }
        decor.addView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        decor.layout(0, 0, 400, 800)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 200, 40)
        assertTrue(field.requestFocus())
        return root
    }

    private fun tell(visible: Int) {
        visibleBottom = visible
        decor.viewTreeObserver.dispatchOnGlobalLayout()
    }

    /** Frame by frame: one long `idleFor` gives a single frame. */
    private fun pass(ms: Long) = repeat((ms / 16).toInt()) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16)) }

    private fun BakeNativeRootView.isOpen() = handleKeyboardModuleCallTyped("isVisible") as Boolean

    private fun moves() = events.filter { it.first == "move" }.map { it.second }

    @Test
    fun aGlideGoesFromWhereItIsToItsAim() {
        val glide = ImeGlide()
        glide.aim(300, open = true)
        assertEquals(0, glide.overlapPx)
        glide.at(0.5f)
        assertEquals(150 to 0.5f, glide.overlapPx to glide.progress)
        // Back again from the middle.
        glide.aim(0, open = false)
        assertEquals(150 to 0.5f, glide.overlapPx to glide.progress)
        glide.at(0.5f)
        assertEquals(75 to 0.25f, glide.overlapPx to glide.progress)
        glide.at(1.002f)
        assertEquals("not past the end", 0 to 0f, glide.overlapPx to glide.progress)
        // Another height of an open keyboard: a bar that follows the progress stays.
        glide.settle(300, open = true)
        glide.aim(260, open = true)
        glide.at(0.5f)
        assertEquals(280 to 1f, glide.overlapPx to glide.progress)
    }

    @Test
    fun openingAndClosingEachHaveOneStartFramesAndOneEnd() {
        val root = root()
        tell(500)
        assertEquals(listOf("willShow" to 0), events)
        assertTrue("open from the start on, for Back", root.isOpen())
        pass(400)
        assertEquals("didShow" to 300, events.last())
        assertEquals(events.size - 2, moves().size)
        assertTrue("frames: ${moves()}", moves().size >= 3 && moves() == moves().sorted() && moves().first() in 1..299)

        events.clear()
        tell(800)
        assertEquals(listOf("willHide" to 300), events)
        assertFalse(root.isOpen())
        pass(400)
        assertEquals("didHide" to 0, events.last())
        assertEquals(events.size - 2, moves().size)
        assertTrue("frames: ${moves()}", moves().size >= 3 && moves() == moves().sortedDescending() && moves().first() in 1..300)
        root.destroy()
    }

    /** AndroidX's curve covers most of the way in the first frame of opening. Closing has no such step. */
    @Test
    fun noFrameMovesFurtherThanTheCurvesOfAndroidXDo() {
        val root = root()
        for ((visible, limitPx) in listOf(500 to 270, 800 to 54)) {
            events.clear()
            tell(visible)
            pass(400)
            val heights = events.map { it.second }
            val steps = heights.zipWithNext { from, to -> kotlin.math.abs(to - from) }
            assertTrue("largest step ${steps.max()} of 300, limit $limitPx: $heights", steps.max() <= limitPx)
            assertTrue("not past the end: $heights", heights.all { it in 0..300 })
        }
        root.destroy()
    }

    /**
     * As from Android 11 on: the page hears one start, whatever the keyboard does before the end, and one end that says
     * how it ended. Gboard on Android 9 comes up with letters and goes on to digits, which are lower.
     */
    @Test
    fun aChangeOnTheWayIsTheSameMovementWithAnotherAim() {
        val ways = listOf(
            "higher" to listOf(500, 440), "lower" to listOf(500, 540), "back" to listOf(500, 800),
            "lower, then higher" to listOf(500, 540, 440), "back and up again" to listOf(500, 800, 500),
            "lower, then back" to listOf(500, 540, 800),
        )
        for ((name, way) in ways) for (ms in listOf(0L, 16L, 48L)) {
            val root = root()
            events.clear()
            for (visible in way) {
                val before = events.lastOrNull()
                tell(visible)
                if (before != null) assertEquals("$name after $ms ms: no event of its own", before, events.last())
                pass(ms)
            }
            val endPx = 800 - way.last()
            assertEquals("$name after $ms ms", endPx > 0, root.isOpen())
            pass(400)
            val phases = events.filter { it.first != "move" }
            assertEquals("$name after $ms ms", listOf("willShow" to 0, (if (endPx > 0) "didShow" else "didHide") to endPx), phases)
            assertEquals("$name after $ms ms", phases, listOf(events.first(), events.last()))
            decor.removeView(root)
        }
    }

    @Test
    fun aKeyboardThatComesBackWhileItLeavesHasOneStartToo() {
        val root = root()
        tell(500)
        pass(400)
        events.clear()
        tell(800)
        pass(96)
        val at = events.last().second
        assertTrue("on the way: $events", at in 1..299)
        val from = events.size
        tell(540)
        pass(400)
        assertEquals(listOf("willHide" to 300, "didShow" to 260), events.filter { it.first != "move" })
        assertTrue("no jump back: $events", events.drop(from).all { it.second in minOf(at, 260)..maxOf(at, 260) })
        root.destroy()
    }

    @Test
    fun aLayoutOnTheWayWithoutAChangeIsNoNewStart() {
        val root = root()
        tell(500)
        pass(32)
        repeat(3) { tell(500) }
        pass(400)
        assertEquals(1, events.count { it.first == "willShow" })
        assertEquals(1, events.count { it.first == "didShow" })
        root.destroy()
    }

    @Test
    fun withAnimationsOffThereIsOnlyTheEnd() {
        val root = root()
        root.imeState.movement.animationsAreOn = { false }
        tell(500)
        tell(800)
        pass(400)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
        root.destroy()
    }

    /** Something else moves the root up by 100 px, without a layout. A keyboard of 300 px covers 200 px of it there. */
    private fun BakeNativeRootView.restsHigher() {
        offsetTopAndBottom(-100)
        reportKeyboardAtRest()
    }

    @Test
    fun aRootThatRestsElsewhereHearsOnceHowMuchIsCoveredThere() {
        val root = root()
        root.restsHigher()
        assertEquals("closed", emptyList<Any>(), events)
        root.offsetTopAndBottom(100)
        tell(500)
        pass(400)
        events.clear()
        root.restsHigher()
        // A layout that changes nothing has nothing to add.
        tell(500)
        pass(400)
        assertEquals(listOf("didShow" to 200), events)
        root.destroy()
    }

    @Test
    fun aRootThatRestsElsewhereWhileTheKeyboardMovesHearsOneEnd() {
        val root = root()
        tell(500)
        pass(48)
        assertTrue("on the way: $events", events.last().first == "move" && events.last().second in 1..299)
        root.restsHigher()
        pass(400)
        assertEquals(listOf("willShow" to 0, "didShow" to 200), events.filter { it.first != "move" })
        assertEquals("didShow" to 200, events.last())
        root.destroy()
    }

    /** What a hidden page hears when it is shown again is in [BakeImeReturnTest]. */
    @Test
    fun aRootRemovedOnTheWayHearsNothingMore() {
        val root = root()
        tell(500)
        pass(32)
        assertTrue("on the way: $events", moves().lastOrNull() in 1..299)
        decor.removeView(root)
        events.clear()
        pass(400)
        assertEquals(emptyList<Any>(), events)
        root.destroy()
    }
}
