package com.bakenative

import android.app.Activity
import android.content.res.Configuration
import android.os.Looper
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@LooperMode(LooperMode.Mode.PAUSED)
class BakeRootDensityTest {
    private fun root(activity: Activity): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.layout(24, 80, 444, 290)
        root.host.batchRegistry.createView(2L, HostNodeKind.Text, 0)
        root.pageScrollView.scrollLimit = { 100f }
        return root
    }

    // Replay the same logical host commands on retained and freshly created views.
    private fun drawSizes(root: BakeNativeRootView): List<Any> {
        val host = root.host
        val label = host.resolveView(2L) as BakeText
        host.setFrame(label, 5f, 2.4f, 100f, 24f)
        host.setVisual(label, 0, 3f, 4f, 5f, 6f, 1.5f, -1, 1f, 0, 0f)
        host.setText(label, "One line", -1, 13.5f, 400, 0, 0, lineHeightDp = 18f, insetLeftDp = 2f)
        host.setTransformMatrix(label, 1f, 0f, 0f, 1f, 7.5f, -2.25f, 0.5f, 0.5f)
        assertEquals(7.5f * root.density, label.translationX, 0f)
        assertEquals(-2.25f * root.density, label.translationY, 0f)
        val natural = host.measurer.measure("One line", 13.5f, 400, 0, Float.POSITIVE_INFINITY)
        val width = Float.fromBits((natural ushr 32).toInt())
        val fit = host.measurer.measure("One line", 13.5f, 400, 0, width)
        assertEquals(natural.toInt(), fit.toInt())
        assertEquals(13.5f * root.density, label.paint.textSize, 0f)
        assertEquals(root.density, label.density, 0f)
        return listOf(
            root.viewportDpForTest, label.left, label.top, label.width, label.height,
            label.box.borderWidthPx, label.box.radii.toList(), label.paint.textSize, label.insetLeftPx,
            label.lineHeightPx, natural, root.pageScrollView.scrollY, label.translationX, label.translationY,
        )
    }

    @Test
    fun densityChangeAtEqualSizeMatchesAFreshEmbeddedRoot() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val metrics = activity.resources.displayMetrics
        val original = metrics.density
        metrics.density = 2f
        val retained = root(activity)
        try {
            retained.pageScrollView.scrollToDp(0f, 16f, false)
            drawSizes(retained)
            for (scale in listOf(2.625f, 1.5f, 2f)) {
                metrics.density = scale
                retained.onConfigurationChangedImpl(Configuration(activity.resources.configuration))
                assertEquals(420f / scale to 210f / scale, retained.viewportDpForTest)
                val fresh = root(activity)
                try {
                    fresh.pageScrollView.scrollToDp(0f, 16f, false)
                    assertEquals(drawSizes(fresh), drawSizes(retained))
                } finally {
                    fresh.destroy()
                }
                retained.layout(24, 80, 444, 290)
                retained.onConfigurationChangedImpl(activity.resources.configuration)
                assertFalse(retained.isLayoutRequested)
            }
        } finally {
            metrics.density = original
            retained.destroy()
        }
    }

    @Test
    fun destroyCancelsAPostedDensityChange() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = root(activity)
        val metrics = root.resources.displayMetrics
        val original = metrics.density
        try {
            root.withDeferredListSync {
                metrics.density = original + 1f
                root.onConfigurationChangedImpl(root.resources.configuration)
                assertTrue(root.densityRefreshPosted)
            }
            root.destroy()
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse(root.densityRefreshPosted)
            assertEquals(original, root.density, 0f)
        } finally {
            metrics.density = original
        }
    }

    @Test
    fun scaleChangesDuringCommitAreCoalescedAfterTheBatch() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = root(activity)
        val metrics = root.resources.displayMetrics
        val original = metrics.density
        try {
            root.withDeferredListSync {
                for (next in listOf(original + 1f, original + 0.5f)) {
                    metrics.density = next
                    root.onConfigurationChangedImpl(root.resources.configuration)
                    assertEquals(original, root.density, 0f)
                    assertTrue(root.densityRefreshPosted)
                }
            }
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse(root.densityRefreshPosted)
            assertEquals(original + 0.5f, root.density, 0f)
            assertEquals(420f / root.density to 210f / root.density, root.viewportDpForTest)
        } finally {
            metrics.density = original
            root.destroy()
        }
    }
}
