package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.ViewGroup
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

/** The movement of the keyboard on Android 9 and 10. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29])
class BakeImeMotionTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val decor = activity.window.decorView as ViewGroup
    private val events = mutableListOf<Pair<String, Int>>()
    private var visibleBottom = 800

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

    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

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

    @Test
    fun openingAndClosingTakeTheTimeOfAndroid11() {
        val root = root()
        for (visible in listOf(500, 800)) {
            events.clear()
            tell(visible)
            pass(256)
            assertFalse("not at the end after 256 ms: $events", events.any { it.first.startsWith("did") })
            pass(100)
            assertEquals(1, events.count { it.first.startsWith("did") })
        }
        root.destroy()
    }

    @Test
    fun noFrameCrossesHalfOfTheWay() {
        val root = root()
        for (visible in listOf(500, 800)) {
            events.clear()
            tell(visible)
            pass(400)
            val steps = events.map { it.second }.zipWithNext { from, to -> kotlin.math.abs(to - from) }
            assertTrue("steps: $steps", steps.max() <= 150)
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

    @Test
    fun aRootHiddenOnTheWayIsToldTheEndWhenItIsShownAgain() {
        val root = root()
        tell(500)
        pass(32)
        decor.removeView(root)
        events.clear()
        pass(400)
        assertEquals("nothing runs for a removed root", emptyList<Any>(), events)
        visibleBottom = 800
        decor.addView(root)
        root.layout(0, 0, 400, 800)
        decor.viewTreeObserver.dispatchOnGlobalLayout()
        assertEquals(listOf("didHide" to 0), events.filter { it.first.startsWith("did") })
        root.destroy()
    }
}
