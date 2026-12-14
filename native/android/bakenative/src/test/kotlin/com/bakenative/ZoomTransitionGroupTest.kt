package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.transition.Fade as PlatformFade
import androidx.transition.Fade as AndroidXFade
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ZoomTransitionGroupTest {
    @Test
    fun bakeViewBecomesTransitionGroupWhenItPaintsVisualContent() {
        val context = RuntimeEnvironment.getApplication()
        val view = BakeView(context)
        assertFalse("Transparent wrapper BakeView should not be a transition group", view.isTransitionGroup)

        // Painting a CSS background (e.g. .gallery-detail #101014) must expose the view as a
        // transition group even though Android's View.background remains null.
        view.applyVisual(0xFF101014.toInt(), 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f, 0, 0)
        assertNull(view.background)
        assertTrue("BakeView with solid background must be a transition group for Fade", view.isTransitionGroup)

        // Clearing back to transparent restores non-group behavior.
        view.applyVisual(Color.TRANSPARENT, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f, 0, 0)
        assertFalse(view.isTransitionGroup)

        // Gradients and backdrop blurs also paint visual surfaces.
        view.applyGradient(180f, 2, Color.TRANSPARENT, Color.BLACK, 0, 0, 0f, 1f, 0f, 0f)
        assertTrue("BakeView with gradient must be a transition group", view.isTransitionGroup)
    }

    @Test
    fun explicitSetTransitionGroupOverridesVisualContent() {
        val context = RuntimeEnvironment.getApplication()
        val view = BakeView(context)
        view.applyVisual(0xFF101014.toInt(), 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f, 0, 0)
        assertTrue(view.isTransitionGroup)

        view.isTransitionGroup = false
        assertFalse("Explicit setTransitionGroup(false) must override drawn background", view.isTransitionGroup)

        view.isTransitionGroup = true
        assertTrue("Explicit setTransitionGroup(true) must stay true", view.isTransitionGroup)
    }

    @Test
    fun zoomTransitionsKeepSourceScreenVisibleWhileFadingDestination() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        BakeNativeScreen.zoomTransitions(activity)

        assertTrue(activity.window.enterTransition is PlatformFade)
        assertTrue(activity.window.returnTransition is PlatformFade)
        assertNull("Source screen must stay visible behind the zooming shared element", activity.window.exitTransition)
        assertNull("Source screen must stay visible during return zoom", activity.window.reenterTransition)
        assertNotNull(activity.window.sharedElementEnterTransition)
        assertNotNull(activity.window.sharedElementReturnTransition)
    }

    @Test
    fun fragmentZoomBuiltInFadesDestinationWithoutFadingSourceAway() {
        val zoom = requireNotNull(BakeScreenTransition.builtIns["zoom"]).invoke(emptyMap<String, Any>())
        assertTrue(zoom.enter is AndroidXFade)
        assertTrue(zoom.popExit is AndroidXFade)
        assertNull(zoom.exit)
        assertNull(zoom.popEnter)
        assertNotNull(zoom.sharedElement)
    }

    @Test
    fun syncSystemBarsPreservesDecorBackgroundAlphaDuringPostponedEnterTransition() {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity = controller.get()
        activity.actionBar?.hide()
        // Simulate EnterTransitionCoordinator hiding DecorView's background (alpha = 0)
        // while the destination activity waits for startPostponedEnterTransition().
        val initialDecorBg = ColorDrawable(Color.WHITE).apply { alpha = 0 }
        activity.window.decorView.background = initialDecorBg

        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.syncsHostWindowChrome = true
        activity.setContentView(root)

        root.syncSystemBarsToPageBackground(0xFF101014.toInt())

        val afterBg = activity.window.decorView.background as ColorDrawable
        assertSame(
            "Updating window chrome must mutate the existing ColorDrawable so EnterTransitionCoordinator keeps animating it",
            initialDecorBg,
            afterBg,
        )
        assertEquals(
            "DecorView background alpha=0 set by EnterTransitionCoordinator must not be overwritten with 255",
            0,
            afterBg.alpha,
        )
        assertEquals(0x00101014, afterBg.color)
        // Once EnterTransitionCoordinator animates alpha back to 255, the full page background appears.
        afterBg.alpha = 255
        assertEquals(0xFF101014.toInt(), afterBg.color)
    }
}
