package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Insets
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.Toolbar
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

    /** The Android guide, its Compose sample and `createView` add the root without `mount()`. */
    @Test
    fun aRootAddedWithoutMountIsCoveredOnlyWhereItIs() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        activity.get().setContentView(container)
        val root = newRoot(activity.get())
        container.addView(root)
        window.layout(0, 0, 420, 900)
        root.dispatchApplyWindowInsets(
            WindowInsets.Builder().setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, 96)).build(),
        )
        val pages = listOf(
            Triple("full window", 0 to 900, 900 - 48 - 96),
            Triple("in the middle", 160 to 96, 96),
            Triple("partly behind the top bar", 20 to 200, 200 - 28),
            Triple("partly behind the bottom bar", 760 to 100, 100 - 56),
            Triple("below the window", 1000 to 96, 96),
            Triple("above the window", -200 to 96, 96),
        )
        for ((name, place, page) in pages) {
            val (top, height) = place
            val at = IntArray(2)
            container.getLocationInWindow(at)
            layout(420, height, top = container.top + top - at[1])
            assertEquals(name, 210f to page / 2f, root.viewportDpForTest)
        }
        root.destroy()
        activity.pause().stop().destroy()
    }

    /** A screen that slides in with a translation ends at its laid-out place, where no layout follows. */
    @Test
    fun aScreenThatSlidesInHasItsInsetsFromTheStart() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        activity.get().setContentView(container)
        val root = newRoot(activity.get())
        container.addView(root)
        window.layout(0, 0, 420, 900)
        val at = IntArray(2)
        container.getLocationInWindow(at)
        container.translationY = 900f
        root.dispatchApplyWindowInsets(
            WindowInsets.Builder().setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, 96)).build(),
        )
        layout(420, 900, top = container.top - at[1])
        val page = 210f to (900 - 48 - 96) / 2f
        assertEquals(page, root.viewportDpForTest)
        container.translationY = 0f
        root.getLocationInWindow(at)
        assertEquals("the slide ends where the root is laid out", 0, at[1])
        assertEquals(page, root.viewportDpForTest)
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
    fun opaqueHeaderSubtractsBarHeightAndUpdatesViewportAcrossTransitions() {
        val root = newRoot().apply { headerInHostBar = false }
        container.addView(root, FrameLayout.LayoutParams(800, 1600))
        layout(800, 1600)
        assertEquals(400f to 800f, root.viewportDpForTest)

        // Mount an opaque inline header (56dp = 112px at xhdpi 2x density) -> 800 - 56 = 744dp.
        val hdr = root.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        root.pageScrollView.addView(hdr)
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Contacts","largeTitle":false,"transparent":false,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals(400f to 744f, root.viewportDpForTest)

        // Transparent header lies over the page -> nothing subtracted (full 800dp).
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Contacts","largeTitle":false,"transparent":true,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals(400f to 800f, root.viewportDpForTest)

        // Opaque largeTitle header (64dp = 128px on Android Material) -> 800 - 64 = 736dp.
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Contacts","largeTitle":true,"transparent":false,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals(400f to 736f, root.viewportDpForTest)

        // Hidden header restores full 800dp viewport.
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Contacts","largeTitle":true,"transparent":false,"hidden":true}""",
        )
        root.syncHeaderChrome()
        assertEquals(400f to 800f, root.viewportDpForTest)
        root.destroy()
    }

    @Test
    fun offsetCardWithOpaqueHeaderSubtractsOnlyHeaderInsideRoot() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        activity.get().setContentView(container)
        val root = newRoot(activity.get()).apply { headerInHostBar = false }
        root.mount(container) { _, _, _ -> }
        val insets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, 96))
            .build()
        window.layout(0, 0, 800, 1800)
        root.dispatchApplyWindowInsets(insets)
        // Embedded 320x300dp (640x600px) card offset 160px below top -> no overlapping system bars.
        layout(640, 600, top = 160)
        assertEquals(320f to 300f, root.viewportDpForTest)

        val hdr = root.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        root.pageScrollView.addView(hdr)
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Card","largeTitle":false,"transparent":false,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals(320f to 244f, root.viewportDpForTest)
        root.destroy()
        activity.pause().stop().destroy()
    }

    @Test
    fun offsetRootBelowHostNativeToolbarUsesHostToolbarWithoutDoubleSubtracting() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        val hostToolbar = Toolbar(activity.get()).apply { title = "Host App" }
        // Simulate an Activity layout with a 112px (56dp) native host Toolbar above an offset,
        // smaller-than-window BakeNativeRootView (360x500dp = 720x1000px at top = 160px).
        val outer = FrameLayout(activity.get())
        outer.addView(hostToolbar, FrameLayout.LayoutParams(800, 112))
        outer.addView(container, FrameLayout.LayoutParams(720, 1000))
        activity.get().setContentView(outer)
        window.layout(0, 0, 800, 1800)
        hostToolbar.layout(0, 0, 800, 112)

        val root = newRoot(activity.get()).apply {
            this.hostToolbar = hostToolbar
            headerInHostBar = true
            ignoresSafeArea = true
        }
        container.addView(root, FrameLayout.LayoutParams(720, 1000))
        layout(720, 1000, top = 160)
        assertEquals(360f to 500f, root.viewportDpForTest)

        // Opaque BakeNative <Header> syncs into the host Toolbar instead of pinning a second bar
        // inside the root, so the root keeps its full 500dp height below the host Toolbar.
        val hdr = root.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        root.pageScrollView.addView(hdr)
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Details","largeTitle":false,"transparent":false,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals("Details", hostToolbar.title)
        assertEquals(360f to 500f, root.viewportDpForTest)

        // Transparent header overlays the root without shrinking the 500dp viewport either.
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Hero","largeTitle":false,"transparent":true,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals(360f to 500f, root.viewportDpForTest)
        root.destroy()
        activity.pause().stop().destroy()
    }

    @Test
    fun containerMountedOffsetCardUnderHostToolbarKeepsOwnHeaderAndLeavesHostToolbarUntouched() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        val window = activity.get().window.decorView
        val hostToolbar = Toolbar(activity.get()).apply { title = "Host App" }
        val outer = FrameLayout(activity.get())
        outer.addView(hostToolbar, FrameLayout.LayoutParams(800, 112))
        outer.addView(container, FrameLayout.LayoutParams(640, 600))
        activity.get().setContentView(outer)
        window.layout(0, 0, 800, 1800)
        hostToolbar.layout(0, 0, 800, 112)

        // Embedded via mount(container): must never mutate the host Toolbar; its own opaque
        // <Header> (56dp) lives inside the 320x300dp card, yielding a 320x244dp page viewport.
        val root = newRoot(activity.get()).apply {
            this.hostToolbar = hostToolbar
            headerInHostBar = true
        }
        root.mount(container) { _, _, _ -> }
        layout(640, 600, top = 160)
        assertEquals(320f to 300f, root.viewportDpForTest)

        val hdr = root.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        root.pageScrollView.addView(hdr)
        root.host.setCustomPayload(
            hdr,
            0,
            """{"title":"Embedded","largeTitle":false,"transparent":false,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals("Host App", hostToolbar.title)
        assertEquals(320f to 244f, root.viewportDpForTest)
        root.destroy()
        activity.pause().stop().destroy()
    }

    @Test
    fun headerViewportUpdatesAcrossRemoveScreenMoveDisplayNonePayloadAndReload() {
        val root = newRoot().apply { headerInHostBar = false }
        container.addView(root, FrameLayout.LayoutParams(800, 1600))
        layout(800, 1600)
        assertEquals(400f to 800f, root.viewportDpForTest)

        // Two screen wrappers inside pageScrollView.
        val screenA = FrameLayout(container.context)
        val screenB = FrameLayout(container.context).apply { visibility = View.GONE }
        root.pageScrollView.addView(screenA)
        root.pageScrollView.addView(screenB)

        val hdrA = root.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        screenA.addView(hdrA)
        root.host.setCustomPayload(
            hdrA,
            0,
            """{"title":"Screen A","largeTitle":false,"transparent":false,"hidden":false}""",
        )
        root.syncHeaderChrome()
        assertEquals(400f to 744f, root.viewportDpForTest)

        // 1. display: none (View.GONE on ancestor wrapper) restores full 800dp viewport;
        //    restoring View.VISIBLE re-applies 56dp header subtraction.
        screenA.visibility = View.GONE
        root.syncHeaderChrome()
        assertEquals(400f to 800f, root.viewportDpForTest)
        screenA.visibility = View.VISIBLE
        root.syncHeaderChrome()
        assertEquals(400f to 744f, root.viewportDpForTest)

        // 2. Screen switch + moving header to another screen container.
        val hdrB = root.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        screenB.addView(hdrB)
        root.host.setCustomPayload(
            hdrB,
            0,
            """{"title":"Screen B","largeTitle":true,"transparent":false,"hidden":false}""",
        )
        screenA.visibility = View.GONE
        screenB.visibility = View.VISIBLE
        root.showScreenHeader(screenB)
        assertEquals(400f to 736f, root.viewportDpForTest)
        screenB.visibility = View.GONE
        screenA.visibility = View.VISIBLE
        root.showScreenHeader(screenA)
        assertEquals(400f to 744f, root.viewportDpForTest)

        // Move hdrA into hidden screenB and switch back to pageScrollView root scan -> 800dp.
        screenA.removeView(hdrA)
        screenB.addView(hdrA)
        root.showScreenHeader(null)
        assertEquals(400f to 800f, root.viewportDpForTest)

        // Move hdrA back to visible screenA -> 744dp.
        screenB.removeView(hdrA)
        screenA.addView(hdrA)
        root.syncHeaderChrome()
        assertEquals(400f to 744f, root.viewportDpForTest)

        // 3. Removing header directly restores full 800dp viewport.
        screenA.removeView(hdrA)
        root.syncHeaderChrome()
        assertEquals(400f to 800f, root.viewportDpForTest)

        // 4. App reload / fresh root in the same container starts clean with no stale header inset.
        container.removeView(root)
        root.destroy()
        val freshRoot = newRoot().apply { headerInHostBar = false }
        container.addView(freshRoot, FrameLayout.LayoutParams(800, 1600))
        layout(800, 1600)
        assertEquals(400f to 800f, freshRoot.viewportDpForTest)

        val freshHdr = freshRoot.host.createView(VIEW_KIND_HEADER) as BakeHeaderView
        freshRoot.pageScrollView.addView(freshHdr)
        freshRoot.host.setCustomPayload(
            freshHdr,
            0,
            """{"title":"Fresh","largeTitle":true,"transparent":false,"hidden":false}""",
        )
        freshRoot.syncHeaderChrome()
        assertEquals(400f to 736f, freshRoot.viewportDpForTest)
        freshRoot.destroy()
    }
}
