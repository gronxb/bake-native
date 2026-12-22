package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toolbar
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/** What crossed JNI. `sizeInJs` is what `innerHeight` reads: the size of the last native commit. */
internal object NativeCalls {
    val log = mutableListOf<String>()
    var sizeInJs = 0f to 0f
    var onResize: (() -> Unit)? = null
    var js: (() -> Unit)? = null
    /** Runs inside the next native commit, as what it flushes does. */
    var inNextCommit: (() -> Unit)? = null
    private var depth = 0

    fun reset() {
        log.clear()
        sizeInJs = 0f to 0f
        onResize = null
        js = null
        inNextCommit = null
        depth = 0
    }

    fun take(): List<String> = log.toList().also { log.clear() }

    /** Rust holds the document for the whole call, so a second commit inside one is a bug. */
    fun enter(entry: String, body: () -> Unit = {}) {
        log.add(if (depth > 0) "nested $entry" else entry)
        depth++
        try {
            body()
        } finally {
            depth--
        }
    }
}

/** Stands in for the JNI library; every other external function returns 0, false or null. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowNativeRoot : ShadowViewGroup() {
    @Implementation
    fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? {
        NativeCalls.sizeInJs = wDp to hDp
        NativeCalls.enter("commit $wDp x $hDp") {
            NativeCalls.inNextCommit.also { NativeCalls.inNextCommit = null }?.invoke()
        }
        return null
    }

    // jni_events.rs drops an event without a node unless it is pointerover or closerequest.
    @Implementation
    fun nativeDispatchEvent(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean = false

    @Implementation
    fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?) {
        if (name == "test:js") {
            NativeCalls.enter("js") { NativeCalls.js?.invoke() }
        } else {
            NativeCalls.enter("$name ${NativeCalls.sizeInJs.first} x ${NativeCalls.sizeInJs.second}") {
                if (name == "resize") NativeCalls.onResize?.invoke()
            }
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class HeaderViewportCommitTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val toolbar = Toolbar(activity).apply { title = "Host" }
    private val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
    private lateinit var root: BakeNativeRootView

    /** The root is offset below a 56dp host Toolbar and smaller than the window. */
    private fun mount(inHostBar: Boolean) {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.hostToolbar = toolbar
        root.headerInHostBar = inHostBar
        root.nativeHandle = 1L
        root.hermesStarted = true
        column.addView(toolbar, LinearLayout.LayoutParams(720, 112))
        column.addView(root, LinearLayout.LayoutParams(720, 0, 1f))
        activity.setContentView(FrameLayout(activity).apply { addView(column, FrameLayout.LayoutParams(720, 1112)) })
        layoutPass()
        settle()
        NativeCalls.take()
    }

    private fun layoutPass() {
        column.measure(
            View.MeasureSpec.makeMeasureSpec(720, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1112, View.MeasureSpec.EXACTLY),
        )
        column.layout(40, 160, 760, 1272)
    }

    private fun settle() {
        shadowOf(activity.mainLooper).idle()
        layoutPass()
        shadowOf(activity.mainLooper).idle()
    }

    private fun payload(transparent: Boolean = false, hidden: Boolean = false, title: String = "Inbox") =
        """{"title":"$title","largeTitle":false,"transparent":$transparent,"hidden":$hidden}"""

    /** JS runs inside a JNI call and commits a batch, as React does on a tap. */
    private fun js(block: () -> Unit) {
        NativeCalls.js = block
        root.host.onDispatchHostEvent("test:js", null)
    }

    private fun mountHeader(json: String) = js {
        root.host.batchRegistry.commit {
            root.host.batchRegistry.createView(2L, HostNodeKind.Custom, CUSTOM_TYPE_HEADER)
            root.host.batchRegistry.insertChild(1L, 2L, 0)
            setHeader(json)
        }
    }

    private fun setHeader(json: String) =
        root.host.setCustomPayload(root.host.batchRegistry.lookup(2L)!!, CUSTOM_TYPE_HEADER, json)

    private fun updateHeader(json: String) = js { root.host.batchRegistry.commit { setHeader(json) } }

    private fun assertOneChange(size: String) =
        assertEquals(listOf("js", "commit $size", "resize $size"), NativeCalls.take())

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    @Test
    fun rotationAndDensityChangeUnderAnOpaqueToolbarCommitTheSettledSizeOnce() {
        mount(inHostBar = true)
        mountHeader(payload())
        settle()
        NativeCalls.take()
        val metrics = root.resources.displayMetrics
        val original = metrics.density
        try {
            metrics.density = 2.5f
            val landscape = android.content.res.Configuration(root.resources.configuration).apply {
                orientation = android.content.res.Configuration.ORIENTATION_LANDSCAPE
                densityDpi = 400
            }
            root.onConfigurationChangedImpl(landscape)
            assertTrue(NativeCalls.take().isEmpty())
            // The parent owns the toolbar. Only its remaining 1200 x 560 px reach the root.
            root.layout(0, 112, 1200, 672)
            root.publishRequestedViewport()
            assertEquals(480f to 224f, root.viewportDpForTest)
            assertEquals(listOf("commit 480.0 x 224.0", "resize 480.0 x 224.0"), NativeCalls.take())
        } finally {
            metrics.density = original
        }
    }

    @Test
    fun heldDensityChangeCommitsEvenWhenTheLogicalSizeStaysEqual() {
        mount(inHostBar = true)
        val metrics = root.resources.displayMetrics
        val original = metrics.density
        try {
            root.holdViewportUntilLayout()
            metrics.density = 2.5f
            root.onConfigurationChangedImpl(root.resources.configuration)
            root.publishRequestedViewport()
            assertTrue(NativeCalls.take().isEmpty())
            root.layout(0, 112, 900, 1362)
            root.publishRequestedViewport()
            root.syncViewportForSize(900, 1250)
            assertEquals(360f to 500f, root.viewportDpForTest)
            assertEquals(listOf("commit 360.0 x 500.0", "resize 360.0 x 500.0"), NativeCalls.take())
        } finally {
            metrics.density = original
        }
    }

    private fun heldDensityChange(vararg densities: Float, duringHold: () -> Unit = {}) {
        val metrics = root.resources.displayMetrics
        val original = metrics.density
        try {
            NativeCalls.take()
            root.holdViewportUntilLayout()
            for (density in densities) {
                metrics.density = density
                root.onConfigurationChangedImpl(root.resources.configuration)
                root.publishRequestedViewport()
                assertTrue(NativeCalls.take().isEmpty())
            }
            duringHold()
            root.layout(0, 112, 720, 1112)
            root.publishRequestedViewport()
        } finally {
            metrics.density = original
        }
    }

    private fun scrollView(): BakeScroll {
        val registry = root.host.batchRegistry
        registry.createView(3L, HostNodeKind.ScrollView, 0)
        registry.insertChild(1L, 3L, 0)
        return (registry.lookup(3L) as BakeScroll).apply {
            scrollLimit = { 100f }
            scrollToDp(0f, 16f, false)
            assertEquals(32, scrollY)
        }
    }

    private fun recycler(offset: Float): BakeRecyclerList {
        val registry = root.host.batchRegistry
        registry.createView(4L, HostNodeKind.List, 0)
        registry.insertChild(1L, 4L, 0)
        repeat(8) {
            registry.createView(5L + it, HostNodeKind.View, 0)
            registry.insertChild(4L, 5L + it, it)
        }
        val list = registry.lookup(4L) as BakeRecyclerList
        root.host.setListFlags(list, LIST_FLAG_STICKY_BOTTOM)
        root.host.setListConfig(list, 20, 50f, false)
        registry.setFrame(4L, 0f, 0f, 240f, 200f)
        list.scrollToDp(0f, offset)
        assertTrue(list.childCount > 0)
        assertEquals(offset, list.currentScrollOffsetDp().second, 0f)
        return list
    }

    private fun commitRows(list: BakeRecyclerList, commands: () -> Unit = {}) {
        NativeCalls.inNextCommit = {
            root.host.batchRegistry.commit {
                root.host.setListConfig(list, 20, 50f, false)
                root.host.batchRegistry.setFrame(4L, 0f, 0f, 240f, 160f)
                commands()
            }
        }
    }

    @Test
    fun resizeScrollCommandWinsOverDensityRestore() {
        mount(inHostBar = true)
        val view = scrollView()
        val registry = root.host.batchRegistry
        NativeCalls.onResize = { registry.commit { registry.setScrollTo(3L, 0f, 44f, false) } }
        heldDensityChange(2.5f)
        assertEquals(110, view.scrollY)
    }

    @Test
    fun resizeListIndexWinsOverDensityRestore() {
        mount(inHostBar = true)
        val list = recycler(116f)
        commitRows(list)
        NativeCalls.onResize = {
            root.host.batchRegistry.commit { root.host.applyListScrollToIndex(list, 1, 8, false) }
        }
        heldDensityChange(2.5f)
        assertEquals(400f, list.currentScrollOffsetDp().second, 0f)
    }

    @Test
    fun resizeReadsRestoredScrollEvenWhenTheCommitChangesTheHeader() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        val view = scrollView()
        NativeCalls.inNextCommit = {
            root.host.batchRegistry.commit { setHeader(payload(transparent = true)) }
        }
        val offsets = mutableListOf<Int>()
        NativeCalls.onResize = { offsets.add(view.scrollY) }
        heldDensityChange(2.5f)
        val calls = NativeCalls.take()
        assertEquals(calls.toString(), 2, calls.count { it.startsWith("commit") })
        assertEquals(listOf(40), offsets)
    }

    @Test
    fun heldDensityChangeRestoresTheVisibleRowAndItsFractionBeforeResize() {
        mount(inHostBar = true)
        val list = recycler(116f)
        commitRows(list)
        val offsets = mutableListOf<Float>()
        NativeCalls.onResize = { offsets.add(list.currentScrollOffsetDp().second) }
        heldDensityChange(2.5f)
        assertEquals(listOf(116f), offsets)
        assertEquals(116f, list.currentScrollOffsetDp().second, 0f)
        assertEquals(-40, list.getChildAt(0).top)
    }

    @Test
    fun heldDensityChangeKeepsTheListPinnedToItsNewEnd() {
        mount(inHostBar = true)
        val list = recycler(800f)
        assertTrue(list.metrics.pinned)
        commitRows(list)
        val offsets = mutableListOf<Float>()
        NativeCalls.onResize = { offsets.add(list.currentScrollOffsetDp().second) }
        heldDensityChange(2.5f)
        assertEquals(listOf(840f), offsets)
        assertEquals(840f, list.currentScrollOffsetDp().second, 0f)
        assertTrue(list.metrics.pinned)
    }

    @Test
    fun twoDensityChangesInOneHoldCommitOnceWithTheOriginalOffset() {
        mount(inHostBar = true)
        val view = scrollView()
        val list = recycler(116f)
        commitRows(list)
        heldDensityChange(2.5f, 3f)
        assertEquals(listOf("commit 240.0 x 333.33334", "resize 240.0 x 333.33334"), NativeCalls.take())
        assertEquals(48, view.scrollY)
        assertEquals(116f, list.currentScrollOffsetDp().second, 0f)
    }

    @Test
    fun prependInTheDensityCommitKeepsTheSameRowsVisible() {
        mount(inHostBar = true)
        val list = recycler(116f)
        NativeCalls.inNextCommit = {
            root.host.batchRegistry.commit {
                root.host.applyListPrepend(list, 1, 2)
                root.host.setListConfig(list, 22, 50f, false)
                root.host.batchRegistry.setFrame(4L, 0f, 0f, 240f, 160f)
            }
        }
        heldDensityChange(2.5f)
        assertEquals(216f, list.currentScrollOffsetDp().second, 0f)
        assertEquals(-40, list.getChildAt(0).top)
    }

    @Test
    fun reloadDuringAHoldClearsPageScrollButStillCommitsTheDensity() {
        mount(inHostBar = true)
        root.pageScrollView.scrollLimit = { 100f }
        root.pageScrollView.scrollToDp(0f, 16f, false)
        assertEquals(32, root.pageScrollView.scrollY)
        heldDensityChange(2.5f) {
            root.resetForReload(root.nativeHandle)
            assertEquals(0, root.pageScrollView.scrollY)
            assertTrue(root.host.batchRegistry.hasDensityChange)
        }
        assertEquals(0, root.pageScrollView.scrollY)
        assertEquals(listOf("commit 288.0 x 400.0"), NativeCalls.take())
    }

    @Test
    fun aScrollBetweenTwoHeldDensityChangesBecomesTheNewAnchor() {
        mount(inHostBar = true)
        val view = scrollView()
        val list = recycler(116f)
        val registry = root.host.batchRegistry
        commitRows(list)
        heldDensityChange(2.5f) {
            js {
                registry.commit {
                    registry.setScrollTo(3L, 0f, 44f, false)
                    // 46dp into the row: 115px at B, past the old 100px row at A.
                    registry.lists.listScrollTo(4L, 346f, false)
                }
            }
            root.resources.displayMetrics.density = 3f
            root.onConfigurationChangedImpl(root.resources.configuration)
            root.publishRequestedViewport()
            assertEquals(listOf("js"), NativeCalls.take())
        }
        assertEquals(132, view.scrollY)
        assertEquals(346f, list.currentScrollOffsetDp().second, 0f)
        assertEquals(listOf("commit 240.0 x 333.33334", "resize 240.0 x 333.33334"), NativeCalls.take())
    }

    @Test
    fun commandsIssuedDuringTheHoldWinOverBothRestores() {
        mount(inHostBar = true)
        val view = scrollView()
        val list = recycler(116f)
        val registry = root.host.batchRegistry
        heldDensityChange(2.5f) {
            js {
                registry.commit {
                    registry.setScrollTo(3L, 0f, 44f, false)
                    registry.lists.listScrollTo(4L, 320f, false)
                }
            }
        }
        assertEquals(110, view.scrollY)
        assertEquals(320f, list.currentScrollOffsetDp().second, 0f)
    }

    @Test
    fun commandsQueuedInTheDensityCommitWinOverBothRestores() {
        mount(inHostBar = true)
        val view = scrollView()
        val list = recycler(116f)
        val registry = root.host.batchRegistry
        commitRows(list) {
            registry.setScrollTo(3L, 0f, 44f, false)
            registry.lists.listScrollTo(4L, 320f, false)
        }
        heldDensityChange(2.5f)
        assertEquals(110, view.scrollY)
        assertEquals(320f, list.currentScrollOffsetDp().second, 0f)
    }

    @Test
    fun headerInTheHostToolbarPublishesTheNewSizeOnceAfterTheRootIsLaidOutAgain() {
        mount(inHostBar = true)
        assertEquals(360f to 500f, root.viewportDpForTest)
        mountHeader(payload())
        settle()
        assertEquals("Inbox", toolbar.title)
        assertEquals(listOf("js"), NativeCalls.take())

        for (json in listOf(payload(transparent = true), payload(hidden = true))) {
            updateHeader(json)
            assertEquals(View.GONE, toolbar.visibility)
            settle()
            assertOneChange("360.0 x 556.0")

            updateHeader(payload())
            assertEquals(View.VISIBLE, toolbar.visibility)
            settle()
            assertOneChange("360.0 x 500.0")
        }
    }

    @Test
    fun headerInThePagePublishesTheNewSizeOnceAfterTheBatch() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        assertOneChange("360.0 x 444.0")

        for (json in listOf(payload(transparent = true), payload(hidden = true))) {
            updateHeader(json)
            settle()
            assertOneChange("360.0 x 500.0")
            updateHeader(payload())
            settle()
            assertOneChange("360.0 x 444.0")
        }
    }

    @Test
    fun headerChangeThatKeepsTheSizePublishesNothing() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        NativeCalls.take()
        updateHeader(payload(title = "Mail"))
        settle()
        assertEquals(listOf("js"), NativeCalls.take())

        // Transparent and back in one JS turn: the size never settled on anything new.
        js {
            root.host.batchRegistry.commit { setHeader(payload(transparent = true)) }
            root.host.batchRegistry.commit { setHeader(payload()) }
        }
        settle()
        assertEquals(listOf("js"), NativeCalls.take())
    }

    @Test
    fun removingTheHeaderInABatchRestoresTheFullSizeOnce() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        NativeCalls.take()
        js {
            root.host.batchRegistry.commit {
                root.host.batchRegistry.removeChild(1L, 2L)
                root.host.batchRegistry.releaseView(2L)
            }
        }
        settle()
        assertOneChange("360.0 x 500.0")
    }

    @Test
    fun aNotificationRequestedWhileJsRunsIsKeptUntilItReturns() {
        mount(inHostBar = false)
        js {
            root.syncViewportForSize(root.width, root.height)
            root.notifyJsViewportChange()
        }
        // The size did not change, but the request to notify is not dropped.
        assertEquals(listOf("js", "resize 360.0 x 500.0"), NativeCalls.take())
        settle()
        assertTrue(NativeCalls.take().isEmpty())
    }

    @Test
    fun aSafeAreaChangeCommitsAndNotifiesOnce() {
        mount(inHostBar = false)
        fun bars(bottom: Int) = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, bottom))
            .build()
        root.dispatchApplyWindowInsets(bars(96))
        settle()
        val calls = NativeCalls.take()
        assertEquals(calls.toString(), 1, calls.count { it.startsWith("commit") })
        assertEquals(calls.toString(), 1, calls.count { it.startsWith("resize") })
        root.dispatchApplyWindowInsets(bars(96))
        settle()
        assertTrue(NativeCalls.take().isEmpty())
    }
}
