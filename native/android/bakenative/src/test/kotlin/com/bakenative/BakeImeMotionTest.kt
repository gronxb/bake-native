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
        root.imeState.below30.animationsAreOn = { true }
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

    @Test
    fun aChangeOnTheWayStartsFromThere() {
        val root = root()
        tell(500)
        pass(48)
        val at = moves().last()
        assertTrue("on the way: $at", at in 1..299)
        events.clear()
        tell(800)
        assertEquals(listOf("willHide" to at), events)
        pass(400)
        assertTrue("no jump: ${moves()}", moves().all { it <= at })
        assertEquals("one end, not that of the first movement", listOf("didHide" to 0), events.filter { it.first.startsWith("did") })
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
        root.imeState.below30.animationsAreOn = { false }
        tell(500)
        tell(800)
        pass(400)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
        root.destroy()
    }

    /** What a hidden page hears when it is shown again is in [BakeImeReturnTest]. */
    @Test
    fun aRootRemovedOnTheWayHearsNothingMore() {
        val root = root()
        tell(500)
        pass(32)
        assertTrue("on the way: $events", moves().last() in 1..299)
        decor.removeView(root)
        events.clear()
        pass(400)
        assertEquals(emptyList<Any>(), events)
        root.destroy()
    }
}
