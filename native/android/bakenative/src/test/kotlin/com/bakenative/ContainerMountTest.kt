package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Insets
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "xhdpi")
class ContainerMountTest {
    private val container = FrameLayout(RuntimeEnvironment.getApplication())

    private fun newRoot(context: Context = container.context): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    private fun layout(width: Int, height: Int, top: Int = 0) {
        container.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        container.layout(0, top, width, top + height)
    }

    @Test
    fun globalBindingRequiresOneAppRootAndRestoresItAfterSiblingDisposal() {
        val app = newRoot().apply { isAppRoot = true }
        val card = newRoot()
        val values = mutableMapOf<BakeNativeRootView, Boolean>()
        val roots = AppRootBinding<BakeNativeRootView> { view, eligible -> values[view] = eligible }
        roots.start(card, card.isAppRoot)
        assertEquals(false, values[card])
        roots.start(app, app.isAppRoot)
        assertEquals(false, values[app])
        roots.stop(card)
        assertEquals(true, values[app])
        roots.start(card, card.isAppRoot)
        assertEquals(false, values[app])
        roots.stop(app)
        assertEquals(false, values[card])
        roots.stop(card)
        app.destroy()
        card.destroy()
    }

    @Test
    fun pauseAndResumeChangeAppStateOnlyForVisibleRoots() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        activity.get().setContentView(container)
        val page = newRoot(activity.get())
        val card = newRoot(activity.get())
        container.addView(page)
        container.addView(card)
        card.onVisibilityAggregated(false)

        // Capture the actual host events in the pre-Hermes queue without loading JNI.
        page.nativeHandle = 1L
        card.nativeHandle = 2L
        try {
            activity.pause().resume()
            assertEquals(
                listOf("__bakeAppState" to "inactive", "__bakeAppState" to "active"),
                page.devState.pendingHostEvents.drain(),
            )
            assertTrue(card.devState.pendingHostEvents.drain().isEmpty())
        } finally {
            page.nativeHandle = 0L
            card.nativeHandle = 0L
            activity.pause().stop().destroy()
        }
    }

    @Test
    fun hidingACardDoesNotHideItsSiblingOrWakeItWhenTheActivityIsStopped() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        activity.get().setContentView(container)
        val a = newRoot()
        val b = newRoot()
        container.addView(a)
        container.addView(b)
        a.onVisibilityAggregated(false)
        assertEquals("hidden", a.devState.visibilityTracker.currentState)
        assertEquals("visible", b.devState.visibilityTracker.currentState)
        a.devState.activityStopped = true
        a.onVisibilityAggregated(true)
        assertEquals("hidden", a.devState.visibilityTracker.currentState)
        a.devState.activityStopped = false
        a.onVisibilityAggregated(true)
        assertEquals("visible", a.devState.visibilityTracker.currentState)
        activity.pause().stop().destroy()
    }

    @Test
    fun keepsHostViewsAndLoadsOnceAtFirstUsableSizeInDp() {
        val sibling = View(container.context)
        container.addView(sibling)
        val root = newRoot()
        val sizes = mutableListOf<Pair<Float, Float>>()
        root.mount(container) { view, width, height ->
            assertSame(root, view)
            assertSame(container, view.parent)
            sizes.add(width to height)
        }
        layout(420, 0)
        assertTrue(sizes.isEmpty())
        layout(420, 260)
        layout(420, 600)
        assertEquals(listOf(210f to 130f), sizes)
        assertEquals(600, root.height)
        assertSame(container, sibling.parent)
        root.destroy()
    }

    @Test
    fun onlySubtractsSystemBarsOverlappingTheContainer() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        activity.get().setContentView(container)
        val root = newRoot()
        val heights = mutableListOf<Float>()
        root.mount(container) { _, _, height -> heights.add(height) }
        val insets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, 96))
            .build()
        window.layout(0, 0, 420, 900)
        root.dispatchApplyWindowInsets(insets)
        layout(420, 96, top = 160)
        assertEquals(listOf(48f), heights)
        root.destroy()
        activity.pause().stop().destroy()
    }

    @Test
    fun measuredContainerBootstrapsContentBeforeThereIsADocumentHeight() {
        val root = newRoot()
        root.fitsContent = true
        val sizes = mutableListOf<Pair<Float, Float>>()
        root.mount(container) { _, width, height -> sizes.add(width to height) }
        layout(420, 96)
        assertEquals(listOf(210f to 48f), sizes)
        root.destroy()
    }

    @Test
    fun destroyCancelsPendingLoad() {
        val root = newRoot()
        root.mount(container) { _, _, _ -> error("Loaded after teardown") }
        root.destroy()
        layout(420, 260)
    }

    @Test
    fun embeddedCardWithoutMountClipsSystemBarsAndUpdatesOnScrollAndExplicitOverride() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        activity.get().setContentView(container)
        val root = newRoot(activity.get())
        container.addView(root, FrameLayout.LayoutParams(420, 96))
        val insets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, 96))
            .build()
        window.layout(0, 0, 420, 900)
        root.dispatchApplyWindowInsets(insets)

        // Card in the middle of the window gets zero bar insets even without mount().
        layout(420, 96, top = 160)
        assertEquals(0, root.pageScrollView.top)
        assertEquals(96, root.pageScrollView.bottom)
        assertEquals(210f to 48f, root.viewportDpForTest)

        // Parent scrolls card up so its top 28px overlaps the 48px status bar.
        container.offsetTopAndBottom(-140)
        root.onAncestorScrollChanged()
        assertEquals(28, root.pageScrollView.top)
        assertEquals(96, root.pageScrollView.bottom)
        assertEquals(210f to 34f, root.viewportDpForTest)

        // Explicit setSafeAreaInsets(0, 0, 0, 0) removes that top bar space immediately.
        root.setSafeAreaInsets(0f, 0f, 0f, 0f)
        assertEquals(0, root.pageScrollView.top)
        assertEquals(96, root.pageScrollView.bottom)
        assertEquals(210f to 48f, root.viewportDpForTest)

        root.destroy()
        activity.pause().stop().destroy()
    }

    @Test
    fun zeroInitialSizeDefersLoadUntilFirstUsableLayout() {
        val root = newRoot()
        container.addView(root, FrameLayout.LayoutParams(420, 260))
        root.loadBundle(null, ByteArray(0), 0f, 0f)
        assertTrue(root.pendingDeferredLoad != null)

        // Zero-height layout keeps the load deferred for non-fitsContent roots.
        layout(420, 0)
        assertTrue(root.pendingDeferredLoad != null)

        // First nonempty layout consumes the deferred load with the container's real size.
        layout(420, 260)
        assertEquals(null, root.pendingDeferredLoad)
        assertEquals(210f to 130f, root.viewportDpForTest)
        root.destroy()
    }
}
