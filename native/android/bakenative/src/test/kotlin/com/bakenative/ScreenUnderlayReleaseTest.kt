package com.bakenative

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.transition.Transition
import androidx.transition.TransitionListenerAdapter
import androidx.transition.TransitionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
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
import java.util.concurrent.TimeUnit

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
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    /** A root in an activity whose screens leave with a 200 ms `UNDER` transition. */
    private class Stage {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity: Activity = controller.get()
        val window = FrameLayout(activity).also { activity.setContentView(it) }
        val root: BakeNativeRootView
        private val own: List<View>
        val screens = ArrayList<View>()
        var running: Transition? = null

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
            val transition = BakeScreenTimelineTransition(ScreenTimeline.static(200), ScreenZOrder.UNDER)
            // Added first, so it runs before the listener that releases the underlay.
            transition.addListener(object : TransitionListenerAdapter() {
                override fun onTransitionStart(transition: Transition) {
                    running = transition
                }

                override fun onTransitionEnd(transition: Transition) = onEnd()
            })
            TransitionManager.beginDelayedTransition(root, transition)
            root.removeView(screen)
            root.viewTreeObserver.dispatchOnPreDraw()
        }

        fun closeRoot() = window.removeView(root)

        fun references() = mapOf("root" to WeakReference<Any>(root), "activity" to WeakReference<Any>(activity))
    }

    /** What is left after [scenario]. It runs in a frame of its own, so no local keeps the root or the activity. */
    private fun afterClosing(scenario: (Stage) -> Unit): List<String> {
        val left = ArrayList<String>()
        val references = runAndClose(left, scenario)
        return left + stillHeld(references)
    }

    private fun runAndClose(left: MutableList<String>, scenario: (Stage) -> Unit): Map<String, WeakReference<Any>> {
        val stage = Stage()
        stage.addScreen()
        layOut()
        scenario(stage)
        main.idleFor(1, TimeUnit.SECONDS)
        repeat(stage.underlays().size) { left.add("underlay") }
        stage.closeRoot()
        stage.controller.pause().stop().destroy()
        main.idle()
        return stage.references()
    }

    /** The next frame. A transition only starts in a root that was laid out. */
    private fun layOut() = main.idleFor(32, TimeUnit.MILLISECONDS)

    private fun Stage.leaveAndCheckUnderlay(onEnd: () -> Unit = {}) {
        leave(screens.single(), onEnd)
        assertEquals("one underlay", 1, underlays().size)
        assertSame("below everything else", underlays().single(), root.getChildAt(0))
    }

    private fun Stage.untilTheMiddle() {
        main.idleFor(100, TimeUnit.MILLISECONDS)
        assertEquals("setup: the transition is over already", 1, underlays().size)
    }

    private fun Stage.cancel() {
        Transition::class.java.getDeclaredMethod("cancel").apply { isAccessible = true }.invoke(running!!)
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
        afterClosing { stage ->
            val next = stage.addScreen()
            layOut()
            stage.leave(stage.screens.first()) {
                Handler(Looper.getMainLooper()).post { stage.leave(next) }
            }
            val first = stage.underlays().single()
            main.idleFor(300, TimeUnit.MILLISECONDS)
            assertSame("the second transition runs in the same underlay", first, stage.underlays().single())
            assertSame("below everything else", first, stage.root.getChildAt(0))
        },
    )
}
