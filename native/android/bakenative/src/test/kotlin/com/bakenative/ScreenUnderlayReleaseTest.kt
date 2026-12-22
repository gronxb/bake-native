package com.bakenative

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.transition.TransitionManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.ref.WeakReference
import java.util.concurrent.TimeUnit

/** A screen transition keeps its container only while it runs, also when the container is closed during it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class ScreenUnderlayReleaseTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val window = FrameLayout(activity).also { activity.setContentView(it) }
    private val main = shadowOf(activity.mainLooper)

    @After
    fun tearDown() {
        controller.pause().stop().destroy()
    }

    private fun startPop(closeDuringIt: Boolean): Map<String, WeakReference<ViewGroup>> {
        val scene = FrameLayout(activity)
        val screen = View(activity)
        scene.addView(screen)
        window.addView(scene, FrameLayout.LayoutParams(400, 800))
        main.idle()
        TransitionManager.beginDelayedTransition(
            scene, BakeScreenTimelineTransition(ScreenTimeline.static(200), ScreenZOrder.UNDER),
        )
        scene.removeView(screen)
        scene.viewTreeObserver.dispatchOnPreDraw()
        assertTrue("The leaving screen is in an underlay", scene.childCount == 1 && scene.getChildAt(0) is FrameLayout)
        if (closeDuringIt) window.removeView(scene)
        main.idleFor(1, TimeUnit.SECONDS)
        if (!closeDuringIt) {
            assertEquals("The underlay goes with the transition", 0, scene.childCount)
            window.removeView(scene)
            main.idle()
        }
        return mapOf("container" to WeakReference<ViewGroup>(scene))
    }

    @Test
    fun aContainerIsReleasedAfterItsTransition() =
        assertEquals(emptyList<String>(), stillHeld(startPop(closeDuringIt = false)))

    @Test
    fun aContainerClosedDuringItsTransitionIsReleased() =
        assertEquals(emptyList<String>(), stillHeld(startPop(closeDuringIt = true)))
}
