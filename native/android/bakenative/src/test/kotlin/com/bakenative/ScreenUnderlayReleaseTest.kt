package com.bakenative

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.widget.FrameLayout
import androidx.transition.Transition
import androidx.transition.TransitionListenerAdapter
import androidx.transition.TransitionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.lang.ref.WeakReference
import java.time.Duration

/**
 * A screen that leaves under the next one is drawn in an underlay of the root while the transition runs
 * (#575). The underlay goes with the transition, and it never keeps a closed root or its activity.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ScreenUnderlayReleaseTest {
    private val main = shadowOf(Looper.getMainLooper())

    /** Frames come with the clock. By default Robolectric runs a whole animation at the first `idle`. */
    @Before
    fun framesFollowTheClock() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
    }

    /** The clock moves frame by frame: however long one `idleFor` is, it gives a single frame. */
    private fun frames(ms: Long) = repeat((ms / FRAME.toMillis()).toInt()) { main.idleFor(FRAME) }

    /** A root in an activity whose screens leave with a 200 ms `UNDER` transition. */
    private class Stage {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity: Activity = controller.get()
        val window = FrameLayout(activity).also { activity.setContentView(it) }
        val root: BakeNativeRootView
        private val own: List<View>
        val screens = ArrayList<View>()
        var running: Transition? = null

        /** When the last transition started and ended, on the clock of the frames. */
        var startedAt = -1L
        var endedAt = -1L
        var starts = 0
        var ends = 0

        /** The root was closed or the transition cancelled before its end, so it may end early. */
        private var interrupted = false

        init {
            BakeNativeRootView.skipNativeInitForTest = true
            root = try {
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            own = children()
            window.addView(root, FrameLayout.LayoutParams(400, 800))
        }

        private fun children() = List(root.childCount) { root.getChildAt(it) }

        /** The views the transitions put into the root. */
        fun underlays(): List<View> = children() - own.toSet() - screens.toSet()

        fun addScreen(): View = View(activity).also {
            screens.add(it)
            root.addView(it)
        }

        fun leave(screen: View, onEnd: () -> Unit = {}) {
            val transition = BakeScreenTimelineTransition(ScreenTimeline.static(DURATION), ScreenZOrder.UNDER)
            // Added first, so it runs before the listener that releases the underlay.
            transition.addListener(object : TransitionListenerAdapter() {
                override fun onTransitionStart(transition: Transition) {
                    running = transition
                    startedAt = SystemClock.uptimeMillis()
                    endedAt = -1L
                    starts++
                }

                override fun onTransitionEnd(transition: Transition) {
                    endedAt = SystemClock.uptimeMillis()
                    ends++
                    onEnd()
                }
            })
            TransitionManager.beginDelayedTransition(root, transition)
            root.removeView(screen)
            root.viewTreeObserver.dispatchOnPreDraw()
        }

        fun interrupt() {
            if (endedAt < 0) interrupted = true
        }

        fun closeRoot() {
            interrupt()
            window.removeView(root)
        }

        /** Without this a transition that never ran, or never ended, would look like a leak or like none. */
        fun assertEnded(transitions: Int) {
            assertEquals("setup: transitions that started", transitions, starts)
            assertEquals("setup: transitions that ended", transitions, ends)
            val took = endedAt - startedAt
            assertTrue("setup: the transition took $took ms", took <= DURATION + 3 * FRAME.toMillis())
            if (!interrupted) assertTrue("setup: the transition took only $took ms", took >= DURATION)
        }

        fun references() = mapOf("root" to WeakReference<Any>(root), "activity" to WeakReference<Any>(activity))
    }

    /** What is left after [scenario]. It runs in a frame of its own, so no local keeps the root or the activity. */
    private fun afterClosing(transitions: Int = 1, scenario: (Stage) -> Unit): List<String> {
        val left = ArrayList<String>()
        val references = runAndClose(left, transitions, scenario)
        return left + stillHeld(references)
    }

    private fun runAndClose(
        left: MutableList<String>,
        transitions: Int,
        scenario: (Stage) -> Unit,
    ): Map<String, WeakReference<Any>> {
        val stage = Stage()
        stage.addScreen()
        frames(LAYOUT)
        scenario(stage)
        frames(1_000)
        stage.assertEnded(transitions)
        repeat(stage.underlays().size) { left.add("underlay") }
        stage.closeRoot()
        stage.controller.pause().stop().destroy()
        frames(LAYOUT)
        return stage.references()
    }

    private fun Stage.leaveAndCheckUnderlay(onEnd: () -> Unit = {}) {
        leave(screens.single(), onEnd)
        assertEquals("one underlay", 1, underlays().size)
        assertSame("below everything else", underlays().single(), root.getChildAt(0))
    }

    private fun Stage.untilTheMiddle() {
        frames(DURATION / 2)
        assertTrue("setup: the transition did not start", startedAt >= 0)
        assertEquals("setup: the transition is over already", -1L, endedAt)
        assertEquals("setup: the underlay is gone already", 1, underlays().size)
    }

    private fun Stage.cancel() {
        interrupt()
        Transition::class.java.getDeclaredMethod("cancel").apply { isAccessible = true }.invoke(running!!)
    }

    /** The other tests stand on this: a transition takes its full time, and its end comes with the frames. */
    @Test
    fun theFramesRunATransitionToItsEnd() {
        val stage = Stage()
        stage.addScreen()
        frames(LAYOUT)
        val before = SystemClock.uptimeMillis()
        stage.leaveAndCheckUnderlay()
        stage.untilTheMiddle()
        frames(1_000)
        stage.assertEnded(1)
        val passed = SystemClock.uptimeMillis() - before
        assertTrue("the clock moved $passed ms", passed >= DURATION / 2 + 1_000 - 2 * FRAME.toMillis())
    }

    @Test
    fun afterAFinishedTransition() = assertEquals(
        emptyList<String>(),
        afterClosing { it.leaveAndCheckUnderlay() },
    )

    @Test
    fun closedInTheMiddle() = assertEquals(
        emptyList<String>(),
        afterClosing {
            it.leaveAndCheckUnderlay()
            it.untilTheMiddle()
            it.closeRoot()
        },
    )

    @Test
    fun closedByAListenerOfTheEnd() = assertEquals(
        emptyList<String>(),
        afterClosing { stage -> stage.leaveAndCheckUnderlay { stage.closeRoot() } },
    )

    @Test
    fun closedAfterTheEndButBeforeThePostedRelease() = assertEquals(
        emptyList<String>(),
        afterClosing { stage ->
            stage.leaveAndCheckUnderlay { Handler(Looper.getMainLooper()).post { stage.closeRoot() } }
        },
    )

    @Test
    fun cancelled() = assertEquals(
        emptyList<String>(),
        afterClosing {
            it.leaveAndCheckUnderlay()
            it.untilTheMiddle()
            it.cancel()
        },
    )

    @Test
    fun closedAndThenCancelled() = assertEquals(
        emptyList<String>(),
        afterClosing {
            it.leaveAndCheckUnderlay()
            it.untilTheMiddle()
            it.closeRoot()
            it.cancel()
        },
    )

    @Test
    fun theUnderlayWasRemovedWithTheOtherViews() = assertEquals(
        emptyList<String>(),
        afterClosing {
            it.leaveAndCheckUnderlay()
            it.root.removeView(it.underlays().single())
        },
    )

    /** The second one starts between the end of the first and its posted release. */
    @Test
    fun twoTransitionsDirectlyAfterEachOtherShareTheUnderlay() = assertEquals(
        emptyList<String>(),
        afterClosing(transitions = 2) { stage ->
            val next = stage.addScreen()
            frames(LAYOUT)
            stage.leave(stage.screens.first()) {
                Handler(Looper.getMainLooper()).post { stage.leave(next) }
            }
            val first = stage.underlays().single()
            frames(300)
            assertSame("the second transition runs in the same underlay", first, stage.underlays().single())
            assertSame("below everything else", first, stage.root.getChildAt(0))
        },
    )

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
        const val DURATION = 200L

        /** Enough for a layout. A transition only starts in a root that was laid out. */
        const val LAYOUT = 48L
    }
}
