package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import android.widget.ScrollView
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.time.Duration

/**
 * A host that does not know the size of its card loads with 0 x 0. The bundle then waits for the
 * first layout, so neither the first frame nor the app ever sees another size.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class FirstLoadSizeTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val container = FrameLayout(RuntimeEnvironment.getApplication())
    private lateinit var root: BakeNativeRootView

    private fun newRoot(fitsContent: Boolean = false) {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(container.context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.fitsContent = fitsContent
        root.holdHydration = true
        root.nativeHandle = 1L
        container.addView(root)
    }

    private fun load(baked: ByteArray?, widthDp: Float = 0f, heightDp: Float = 0f) =
        root.loadBundle(baked, ByteArray(1), widthDp, heightDp)

    private fun layout(width: Int, height: Int, heightMode: Int = View.MeasureSpec.EXACTLY) {
        container.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, heightMode),
        )
        container.layout(0, 0, width, container.measuredHeight)
    }

    /** A view outside a window holds what it posts, so only a window shows a start that was posted. */
    private fun showInWindow() =
        Robolectric.buildActivity(Activity::class.java).setup().get().setContentView(container)

    private fun calls(name: String) = NativeCalls.log.filter { it.startsWith(name) }

    /** The native calls in order, without those that only follow the size. */
    private fun order() = NativeCalls.log
        .filterNot { call -> listOf("commit", "resize", "safeArea", "__bake").any { call.startsWith(it) } }
        .map { if (it.startsWith("eval") || it.startsWith("css")) it else it.substringBefore(' ') }

    @After
    fun tearDown() {
        if (!::root.isInitialized) return
        root.nativeHandle = 0L
        root.destroy()
        NativeCalls.reset()
    }

    @Test
    fun aBakedFrameWithoutASizeLoadsOnceAtTheSizeOfTheFirstLayout() {
        newRoot()
        load(baked = ByteArray(1))
        assertEquals(emptyList<String>(), NativeCalls.take())

        layout(420, 260)
        assertEquals(1, calls("load").size)
        // The document may be sized before the load, but never with another size.
        assertEquals(listOf("commit 210.0 x 130.0"), calls("commit").distinct())

        layout(420, 600)
        assertEquals(1, calls("load").size)
    }

    @Test
    fun anAppWithoutABakedFrameStartsOnceAtTheSizeOfTheFirstLayout() {
        newRoot()
        load(baked = null)
        assertEquals(emptyList<String>(), calls("start"))

        layout(420, 260)
        layout(420, 600)
        assertEquals(listOf("start 210.0 x 130.0"), calls("start"))
    }

    /** In a scrolling parent such a card has no height until its content is loaded. */
    @Test
    fun aCardSizedByItsContentNeedsOnlyAWidth() {
        newRoot(fitsContent = true)
        load(baked = ByteArray(1))
        assertEquals(emptyList<String>(), NativeCalls.take())

        layout(420, 0, View.MeasureSpec.UNSPECIFIED)
        assertEquals(0, root.height)
        assertEquals(1, calls("load").size)
        assertEquals(listOf("commit 210.0 x 1.0"), calls("commit").distinct())
    }

    /** Android drops a layout request made inside a layout, which is where the content arrives. */
    @Test
    fun aCardSizedByItsContentGetsItsHeightInAWindow() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        activity.get().setContentView(ScrollView(activity.get()).apply { addView(container) })
        newRoot(fitsContent = true)
        NativeCalls.contentHeight = 70f
        load(baked = ByteArray(1))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, calls("load").size)
        assertEquals(140, root.height)
    }

    /** A list measures a card right after it attaches it, so the change must have arrived before that. */
    @Test
    fun aCardSizedByItsContentKeepsUpWithAChangeOutsideAWindow() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val list = FrameLayout(activity).also(activity::setContentView)
        newRoot(fitsContent = true)
        NativeCalls.contentHeight = 50f
        load(baked = ByteArray(1))
        layout(420, 0, View.MeasureSpec.UNSPECIFIED)
        fun measured(): Int {
            root.measure(
                View.MeasureSpec.makeMeasureSpec(420, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            )
            return root.measuredHeight
        }
        assertEquals("SETUP: before the change", 100, measured())

        val registry = root.host.batchRegistry
        registry.commit {
            registry.createView(2L, HostNodeKind.TextInput, 0)
            registry.insertChild(1L, 2L, 0)
        }
        NativeCalls.inNextCommit = { NativeCalls.contentHeight = 90f }
        root.host.onSetIntrinsicSize?.invoke(0L, registry.lookup(2L)!!, 210f, 90f)
        shadowOf(Looper.getMainLooper()).idle()

        container.removeView(root)
        list.addView(root)
        assertTrue("SETUP: the card is not in the window", root.isAttachedToWindow)
        assertEquals("at the first measure", 180, measured())
    }

    /** The host hears the content height inside the layout, where Android drops its new height. */
    @Test
    fun aCardWhoseHostSetsItsHeightFromTheContentGetsItInAWindow() {
        showInWindow()
        newRoot()
        root.layoutParams = FrameLayout.LayoutParams(420, 0)
        root.onContentHeight = { dp ->
            root.layoutParams = root.layoutParams.apply { height = (dp * 2).toInt() }
        }
        NativeCalls.contentHeight = 70f
        load(baked = ByteArray(1))
        assertEquals(emptyList<String>(), calls("load"))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, calls("load").size)
        assertEquals(140, root.height)
        assertEquals(210f to 70f, root.viewportDpForTest)
    }

    /** Nothing waits for the content height of such a root, so its first frame is not skipped. */
    @Test
    fun aRootOfAFixedSizeDrawsItsFirstFrame() {
        showInWindow()
        for (askedForHeight in listOf(false, true)) {
            container.removeAllViews()
            newRoot()
            root.layoutParams = FrameLayout.LayoutParams(420, 260)
            if (askedForHeight) root.onContentHeight = {}
            NativeCalls.contentHeight = 70f
            load(baked = ByteArray(1))
            container.measure(
                View.MeasureSpec.makeMeasureSpec(720, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            container.layout(0, 0, 720, 1000)
            assertEquals(1, calls("load").size)
            // The second case shows that this check sees a skipped frame.
            assertEquals(askedForHeight, root.viewTreeObserver.dispatchOnPreDraw())
        }
    }

    /** The first render gets the real width and 1 dp; the real height follows as one resize. */
    @Test
    fun aHeightOfZeroStillStarts() {
        newRoot()
        load(baked = null)
        layout(420, 0)
        assertEquals(listOf("start 210.0 x 1.0"), calls("start"))

        layout(420, 260)
        assertEquals(1, calls("start").size)
        assertEquals(210f to 130f, root.viewportDpForTest)
    }

    @Test
    fun aHiddenRootStartsWhenItGetsItsSize() {
        newRoot()
        root.visibility = View.GONE
        load(baked = null)
        layout(420, 260)
        assertEquals(emptyList<String>(), calls("start"))

        root.visibility = View.VISIBLE
        layout(420, 260)
        assertEquals(listOf("start 210.0 x 130.0"), calls("start"))
    }

    @Test
    fun aHiddenCardInAScrollViewStartsWhenItIsShown() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup()
        activity.get().setContentView(ScrollView(activity.get()).apply { addView(container) })
        newRoot(fitsContent = true)
        root.visibility = View.GONE
        NativeCalls.contentHeight = 70f
        load(baked = ByteArray(1))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(emptyList<String>(), calls("load"))

        root.visibility = View.VISIBLE
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, calls("load").size)
        assertEquals(140, root.height)
    }

    @Test
    fun aRootThatIsAlreadyLaidOutLoadsAtOnce() {
        newRoot()
        layout(420, 260)
        load(baked = null)
        assertEquals(listOf("start 210.0 x 130.0"), calls("start"))
    }

    /** A host can lay a card out before it is in a window, and `hydrate()` starts the app at once. */
    @Test
    fun hydrateBeforeTheFirstLayoutIsKept() {
        newRoot()
        load(baked = ByteArray(1))
        root.hydrate()
        assertEquals(emptyList<String>(), calls("start"))
        layout(420, 260)
        assertEquals(listOf("start 210.0 x 130.0"), calls("start"))
    }

    @Test
    fun anAppWithABakedFrameStartsByItselfAfterTheFirstLayout() {
        showInWindow()
        newRoot()
        root.holdHydration = false
        load(baked = ByteArray(1))
        root.sendEvent("event")
        assertEquals(emptyList<String>(), order())
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        assertEquals(listOf("load", "start", "event"), order())
    }

    @Test
    fun aRootDestroyedBeforeItsFirstLayoutFreesTheBundle() {
        newRoot()
        load(baked = ByteArray(1))
        root.destroy()
        assertNull(root.pendingFirstLoad)
        assertNull(root.pendingHbc)
        layout(420, 260)
        assertEquals(emptyList<String>(), calls("load"))
        assertEquals(emptyList<String>(), calls("start"))
    }

    @Test
    fun eventsSentBeforeTheFirstLayoutArriveInOrder() {
        for (baked in listOf(null, ByteArray(1))) {
            newRoot()
            root.sendEvent("beforeLoad")
            load(baked)
            root.sendEvent("first")
            root.sendEvent("second")
            assertEquals(emptyList<String>(), NativeCalls.take())

            layout(420, 260)
            root.hydrate()
            val load = if (baked == null) emptyList() else listOf("load")
            assertEquals(load + listOf("start", "beforeLoad", "first", "second"), order())
        }
    }

    /** As after a load that does not wait: the app is there, and the host's sheet follows its own. */
    @Test
    fun scriptsAndStylesheetsBeforeTheFirstLayoutFollowTheAppInOrder() {
        newRoot()
        load(baked = null)
        assertTrue(root.loadStylesheet("sheet"))
        root.evalScript("one")
        root.sendEvent("event")
        root.evalScript("two")
        assertEquals(emptyList<String>(), NativeCalls.take())

        layout(420, 260)
        assertEquals(listOf("start", "css sheet", "eval one", "event", "eval two"), order())
        layout(420, 600)
        assertEquals(1, calls("eval one").size)
    }

    /** Over a held first screen a script is queued for the start, and its event waits for it. */
    @Test
    fun callsBeforeTheFirstLayoutKeepAHeldScreenHeld() {
        showInWindow()
        newRoot()
        load(baked = ByteArray(1))
        root.loadStylesheet("sheet")
        root.evalScript("one")
        root.sendEvent("event")
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
        assertEquals(listOf("load", "css sheet", "eval one"), order())

        root.hydrate()
        assertEquals(listOf("load", "css sheet", "eval one", "start", "event"), order())
    }

    /** Loads a folder with one prefetch for "old", sets [later] at once, and starts the app. */
    private fun startWithLaterProps(baked: Boolean, sizeKnown: Boolean, later: Map<String, Any?>) {
        newRoot()
        NativeCalls.prefetchesUser = true
        val dir = folder.newFolder()
        File(dir, "app.hbc").writeBytes(ByteArray(1))
        File(dir, "manifest.json").writeText("{}")
        if (baked) File(dir, "frame.baked").writeBytes(ByteArray(1))
        root.initialProps = mapOf("user" to "old")
        if (sizeKnown) root.loadBundle(dir, 210f, 130f) else root.loadBundle(dir, 0f, 0f)
        assertEquals(1, root.metrics.prefetchesStarted)
        root.initialProps = later
        layout(420, 260)
        root.hydrate()
        assertEquals(1, calls("start").size)
        assertEquals(if (baked) 1 else 0, calls("load").size)
    }

    /** Without a baked frame the app belongs to the load, so waiting for a size changes nothing. */
    @Test
    fun anAppWithoutABakedFrameStartsWithThePropsOfItsLoad() {
        for (sizeKnown in listOf(true, false)) {
            startWithLaterProps(baked = false, sizeKnown, later = mapOf("user" to "new"))
            assertEquals(mapOf("user" to "old"), NativeCalls.globals["__bakeInitialProps"])
            assertEquals(1, root.metrics.prefetchesStarted)
        }
    }

    /** Over a baked frame the app starts later, with the props set by then. */
    @Test
    fun anAppWithABakedFrameDropsThePrefetchOfOlderProps() {
        for (sizeKnown in listOf(true, false)) {
            startWithLaterProps(baked = true, sizeKnown, later = mapOf("user" to "new"))
            assertEquals(mapOf("user" to "new"), NativeCalls.globals["__bakeInitialProps"])
            assertEquals(0, root.metrics.prefetchesStarted)
        }
    }

    @Test
    fun aPropThatNoPrefetchReadsKeepsThePrefetch() {
        for (sizeKnown in listOf(true, false)) {
            val later = mapOf("user" to "old", "tab" to "second")
            startWithLaterProps(baked = true, sizeKnown, later)
            assertEquals(later, NativeCalls.globals["__bakeInitialProps"])
            assertEquals(1, root.metrics.prefetchesStarted)
        }
    }

    @Test
    fun aSecondLoadBeforeTheFirstLayoutKeepsTheCalls() {
        newRoot()
        load(baked = ByteArray(1))
        root.sendEvent("event")
        load(baked = null)
        layout(420, 260)
        assertEquals(listOf("start", "event"), order())
    }

    @Test
    fun callsAroundADestroyBeforeTheFirstLayoutDoNothing() {
        newRoot()
        load(baked = null)
        root.sendEvent("before")
        root.evalScript("before")
        root.loadStylesheet("before")
        root.destroy()
        root.sendEvent("after")
        root.evalScript("after")
        assertFalse(root.loadStylesheet("after"))
        assertFalse(root.handleBackPress())
        root.hydrate()
        root.destroy()

        layout(420, 260)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(emptyList<String>(), order())
    }

    @Test
    fun theFirstRenderHasAHeight() {
        assertEquals(130f, firstLoadHeightDp(fitsContent = false, viewportHeightDp = 130f))
        assertEquals(1f, firstLoadHeightDp(fitsContent = false, viewportHeightDp = 0f))
        assertEquals(1f, firstLoadHeightDp(fitsContent = true, viewportHeightDp = 800f))
    }

    /** Guard: a host that knows the size can load before the layout. */
    @Test
    fun aKnownSizeLoadsAtOnce() {
        newRoot()
        load(baked = ByteArray(1), widthDp = 210f, heightDp = 130f)
        assertEquals(listOf("load", "commit 210.0 x 130.0"), NativeCalls.take())
        layout(420, 260)
        assertEquals(emptyList<String>(), calls("load"))
    }
}
