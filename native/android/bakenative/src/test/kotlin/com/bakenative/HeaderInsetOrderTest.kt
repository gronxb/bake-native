package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toolbar
import com.bakenative.batch.HostNodeKind
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/** Android 11 to 14 with a platform action bar and a window that lays out behind the system bars. */
internal class ActionBarActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(android.R.style.Theme_DeviceDefault)
        super.onCreate(savedInstanceState)
        window.setDecorFitsSystemWindows(false)
        // Creates the action bar before onPostResume(), which turns its animations on.
        setContentView(View(this))
    }
}

/** A window without an action bar, laid out behind the system bars: its content fills it. */
internal class PlainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(android.R.style.Theme_DeviceDefault_NoActionBar)
        super.onCreate(savedInstanceState)
        window.setDecorFitsSystemWindows(false)
    }
}

/**
 * Android dispatches insets before it lays the views out: ViewRootImpl before the measure pass, and
 * the action bar's parent in the middle of its own, with the content still at its old size. These
 * tests replay that order, frame by frame, with a 24dp status bar.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class HeaderInsetOrderTest {
    private val controller = Robolectric.buildActivity(ActionBarActivity::class.java).setup().postResume()
    private val activity = controller.get()
    private val roots = mutableListOf<BakeNativeRootView>()
    private lateinit var root: BakeNativeRootView
    private lateinit var card: LinearLayout
    private var plainController: ActivityController<PlainActivity>? = null

    private fun createRoot() {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        roots.add(root)
        root.nativeHandle = 1L
        root.hermesStarted = true
    }

    private fun insets(top: Int, bottom: Int = 0) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, top, 0, 0))
        .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, bottom))
        .build()

    /** One traversal: insets, then measure and layout. */
    private fun frame(view: View, insets: WindowInsets, height: Int) {
        view.dispatchApplyWindowInsets(insets)
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, WIDTH, height)
    }

    private fun payload(mode: String) =
        """{"title":"Inbox","largeTitle":${mode == "large"},"transparent":${mode == "transparent"},"hidden":${mode == "hidden"}}"""

    private fun js(block: () -> Unit) {
        NativeCalls.js = block
        root.host.onDispatchHostEvent("test:js", null)
    }

    private fun setHeader(mode: String) =
        root.host.setCustomPayload(root.host.batchRegistry.lookup(2L)!!, CUSTOM_TYPE_HEADER, payload(mode))

    private fun mountHeader() = js {
        root.host.batchRegistry.commit {
            root.host.batchRegistry.createView(2L, HostNodeKind.Custom, CUSTOM_TYPE_HEADER)
            root.host.batchRegistry.insertChild(1L, 2L, 0)
            setHeader("large")
        }
    }

    private fun updateHeader(mode: String) = js { root.host.batchRegistry.commit { setHeader(mode) } }

    @After
    fun tearDown() {
        for (view in roots) {
            view.nativeHandle = 0L
            view.destroy()
        }
        plainController?.pause()?.stop()?.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    /** A host Toolbar that keeps the status bar's inset from the page for as long as it is shown. */
    private fun toolbarHost(ignoresSafeArea: Boolean): () -> Unit {
        createRoot()
        root.ignoresSafeArea = ignoresSafeArea
        val toolbar = Toolbar(activity)
        root.hostToolbar = toolbar
        val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        column.addView(toolbar, LinearLayout.LayoutParams(WIDTH, 48 + 112))
        column.addView(root, LinearLayout.LayoutParams(WIDTH, 0, 1f))
        // The column starts at the top of the window, where the status bar is.
        var current = insets(0)
        val content = FrameLayout(activity).apply { addView(column, FrameLayout.LayoutParams(WIDTH, 1160)) }
        content.setOnApplyWindowInsetsListener { _, _ -> current }
        val plain = Robolectric.buildActivity(PlainActivity::class.java).setup().also { plainController = it }.get()
        plain.setContentView(content)
        return {
            val covered = toolbar.visibility != View.GONE
            current = insets(if (covered) 0 else 48)
            frame(column, current, 1160)
            shadowOf(activity.mainLooper).idle()
        }
    }

    @Test
    fun theStatusBarInsetAndTheToolbarsSpaceArePublishedTogether() {
        val nextFrame = toolbarHost(ignoresSafeArea = false)
        nextFrame()
        mountHeader()
        repeat(2) { nextFrame() }
        assertEquals(360f to 500f, root.viewportDpForTest)
        NativeCalls.take()

        // The Toolbar gives back 80dp. A hidden header leaves 24dp of them to the status bar; a
        // transparent one covers the status bar itself, so the page starts at the top.
        for ((mode, size, barMoves) in listOf(
            Triple("transparent", "360.0 x 580.0", true),
            Triple("hidden", "360.0 x 556.0", false),
            Triple("inline", "360.0 x 500.0", true),
            Triple("transparent", "360.0 x 580.0", true),
            Triple("large", "360.0 x 500.0", true),
            Triple("hidden", "360.0 x 556.0", true),
            Triple("large", "360.0 x 500.0", true),
        )) {
            updateHeader(mode)
            repeat(3) { nextFrame() }
            val safeArea = if (barMoves) listOf("safeArea $size") else emptyList()
            assertEquals(mode, listOf("js", "commit $size", "resize $size") + safeArea, NativeCalls.take())
        }
    }

    @Test
    fun anEdgeToEdgeRootCommitsItsNewInsetsWithItsNewSize() {
        val nextFrame = toolbarHost(ignoresSafeArea = true)
        nextFrame()
        mountHeader()
        repeat(2) { nextFrame() }
        NativeCalls.take()
        for ((mode, size) in listOf("hidden" to "360.0 x 580.0", "large" to "360.0 x 500.0")) {
            updateHeader(mode)
            repeat(3) { nextFrame() }
            assertEquals(mode, listOf("js", "commit $size", "resize $size", "safeArea $size"), NativeCalls.take())
        }
    }

    @Test
    @Config(qualifiers = "w360dp-h860dp-xhdpi")
    fun aPlatformActionBarThatAnimatesAwayPublishesTheSettledSizeOnce() {
        createRoot()
        val decor = activity.window.decorView
        // ViewRootImpl runs these frames itself; only the bars it reports are ours.
        decor.setOnApplyWindowInsetsListener { v, _ -> v.onApplyWindowInsets(insets(top = 48, bottom = 96)) }
        activity.setContentView(root)
        val bar = decor.findViewById<View>(
            activity.resources.getIdentifier("action_bar_container", "id", "android"),
        )
        // Without this an animation runs to its end at once.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        fun frames(ms: Long) = repeat((ms / 16).toInt()) { shadowOf(activity.mainLooper).idleFor(Duration.ofMillis(16)) }
        frames(100)
        mountHeader()
        frames(400)
        val shown = root.viewportDpForTest.second
        val barDp = bar.height / 2f
        assertTrue(barDp > 24f)
        NativeCalls.take()

        for (mode in listOf("transparent", "large", "hidden", "inline")) {
            val hides = mode == "transparent" || mode == "hidden"
            updateHeader(mode)
            if (hides) {
                // The bar is no longer "showing", but it leaves over 250ms and keeps its space until then.
                assertFalse(activity.actionBar!!.isShowing)
                frames(100)
                assertEquals(View.VISIBLE, bar.visibility)
                assertEquals(listOf("js"), NativeCalls.take())
            }
            frames(400)
            assertEquals(if (hides) View.GONE else View.VISIBLE, bar.visibility)
            // Below a shown bar the page has no status bar inset. Without the bar a hidden header
            // leaves 24dp to the status bar; a transparent one covers the status bar itself.
            val height = when (mode) {
                "transparent" -> shown + barDp
                "hidden" -> shown + barDp - 24f
                else -> shown
            }
            val size = "360.0 x $height"
            assertEquals(
                mode,
                listOf("commit $size", "resize $size", "safeArea $size"),
                NativeCalls.take().filter { it != "js" },
            )
        }
    }

    @Test
    fun aHeldSizeIsPublishedBeforeTheNextFrameWhenNoLayoutFollows() {
        val nextFrame = toolbarHost(ignoresSafeArea = false)
        nextFrame()
        NativeCalls.take()
        root.dispatchApplyWindowInsets(insets(top = 0, bottom = 96))
        assertEquals(emptyList<String>(), NativeCalls.take())
        // Whatever swallowed the layout, the frame is about to be drawn.
        root.viewTreeObserver.dispatchOnPreDraw()
        assertFalse(root.viewportRequests.awaitingLayout)
        val size = "360.0 x 452.0"
        assertEquals(listOf("commit $size", "resize $size", "safeArea $size"), NativeCalls.take())
        nextFrame()
    }

    @Test
    fun aHoldAfterBoundsSetByTheHostDoesNotBlockTheNextHold() {
        val nextFrame = toolbarHost(ignoresSafeArea = false)
        nextFrame()
        // A host animation can set the bounds itself: onSizeChanged runs and no onLayout follows. A hidden
        // root gets no layout from the next frames either.
        root.setLeftTopRightBottom(root.left, root.top, root.right, root.bottom - 20)
        root.visibility = View.GONE
        for (bottom in listOf(96, 48)) {
            root.dispatchApplyWindowInsets(insets(top = 0, bottom = bottom))
            assertTrue("held with a bar of $bottom", root.viewportRequests.awaitingLayout)
            shadowOf(activity.mainLooper).idleFor(Duration.ofMillis(16))
            root.viewTreeObserver.dispatchOnPreDraw()
            assertFalse("released with a bar of $bottom", root.viewportRequests.awaitingLayout)
        }
    }

    @Test
    fun aRootDetachedWhileItsSizeIsHeldLeavesNothingOnTheWindow() {
        val nextFrame = toolbarHost(ignoresSafeArea = false)
        nextFrame()
        val window = root.rootView.viewTreeObserver
        root.dispatchApplyWindowInsets(insets(top = 0, bottom = 96))
        assertTrue(root.viewportRequests.awaitingLayout)
        NativeCalls.take()
        val published = root.viewportDpForTest

        (root.parent as ViewGroup).removeView(root)
        assertEquals("destroyed on detach", 0L, root.nativeHandle)
        val heldAfterDetach = root.viewportRequests.awaitingLayout
        // The frame callback ends a hold, so a hold that survives a frame means no callback ran.
        val callbackRan = List(3) {
            root.viewportRequests.awaitingLayout = true
            window.dispatchOnPreDraw()
            !root.viewportRequests.awaitingLayout
        }
        assertEquals("callback ran in frames 1 to 3", listOf(false, false, false), callbackRan)
        assertFalse("still held after detach", heldAfterDetach)
        assertEquals(published, root.viewportDpForTest)
        assertEquals(emptyList<String>(), NativeCalls.take())
    }

    /**
     * A 320x540dp card at (40, 100)dp in a 400x700dp window, with a 56dp Toolbar above its root.
     * The navigation bar covers the card's lowest part.
     */
    private fun card(addRoot: (LinearLayout, LinearLayout.LayoutParams) -> Unit): Pair<Toolbar, (WindowInsets) -> Unit> {
        val toolbar = Toolbar(activity)
        card = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        card.addView(toolbar, LinearLayout.LayoutParams(640, 112))
        addRoot(card, LinearLayout.LayoutParams(640, 0, 1f))
        val window = FrameLayout(activity).apply {
            addView(card, FrameLayout.LayoutParams(640, 1080).apply { setMargins(80, 200, 0, 0) })
        }
        val plain = Robolectric.buildActivity(PlainActivity::class.java).setup().also { plainController = it }.get()
        plain.setContentView(window)
        val decor = plain.window.decorView
        var current = insets(top = 0)
        window.setOnApplyWindowInsetsListener { _, _ -> current }
        return toolbar to { bars ->
            if (bars != current) {
                current = bars
                window.dispatchApplyWindowInsets(bars)
            }
            decor.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1400, View.MeasureSpec.EXACTLY),
            )
            decor.layout(0, 0, 800, 1400)
            shadowOf(activity.mainLooper).idle()
        }
    }

    private fun once(size: String) = listOf("commit $size", "resize $size", "safeArea $size")

    @Test
    @Config(qualifiers = "w400dp-h700dp-xhdpi")
    fun anOffsetSmallerRootPublishesOncePerSizeItReallyGets() {
        createRoot()
        val (toolbar, nextFrame) = card { card, params -> card.addView(root, params) }
        root.hostToolbar = toolbar
        nextFrame(insets(top = 0))
        mountHeader()
        repeat(2) { nextFrame(insets(top = 0)) }
        assertEquals(320f to 484f, root.viewportDpForTest)
        NativeCalls.take()

        // The card ends 60dp above the window's bottom, so an 80dp bar covers 20dp of it.
        // The Toolbar's 56dp and those 20dp in the same frame.
        updateHeader("hidden")
        repeat(3) { nextFrame(insets(top = 0, bottom = 160)) }
        assertEquals(listOf("js") + once("320.0 x 520.0"), NativeCalls.take())
        // Only the inset, then only the Toolbar.
        repeat(2) { nextFrame(insets(top = 0, bottom = 200)) }
        assertEquals(once("320.0 x 500.0"), NativeCalls.take())
        updateHeader("large")
        repeat(3) { nextFrame(insets(top = 0, bottom = 200)) }
        assertEquals(listOf("js", "commit 320.0 x 444.0", "resize 320.0 x 444.0"), NativeCalls.take())
        // Neither changes.
        updateHeader("inline")
        repeat(3) { nextFrame(insets(top = 0, bottom = 200)) }
        assertEquals(listOf("js"), NativeCalls.take())
    }

    @Test
    @Config(qualifiers = "w400dp-h700dp-xhdpi")
    fun aMountedCardPublishesOnlyWhatChangesInsideIt() {
        createRoot()
        val (toolbar, nextFrame) = card { card, params ->
            val slot = FrameLayout(activity)
            card.addView(slot, params)
            root.mount(slot) { _, _, _ -> }
        }
        // The card ends 60dp above the window's bottom, so an 80dp bar covers 20dp of it.
        repeat(2) { nextFrame(insets(top = 48, bottom = 160)) }
        assertEquals(320f to 464f, root.viewportDpForTest)
        NativeCalls.take()

        // Bars that change without reaching the card, and a Toolbar that comes and goes.
        repeat(2) { nextFrame(insets(top = 96, bottom = 160)) }
        assertEquals(emptyList<String>(), NativeCalls.take())
        toolbar.visibility = View.GONE
        repeat(3) { nextFrame(insets(top = 48, bottom = 160)) }
        assertEquals(listOf("commit 320.0 x 520.0", "resize 320.0 x 520.0"), NativeCalls.take())
        toolbar.visibility = View.VISIBLE
        repeat(3) { nextFrame(insets(top = 48, bottom = 200)) }
        assertEquals(once("320.0 x 444.0"), NativeCalls.take())
        // The card grows 20dp under the bar: the root's size changes, its page does not.
        card.layoutParams = card.layoutParams.apply { height += 40 }
        repeat(2) { nextFrame(insets(top = 48, bottom = 200)) }
        assertEquals(emptyList<String>(), NativeCalls.take())
        card.layoutParams = card.layoutParams.apply { height -= 40 }
        repeat(2) { nextFrame(insets(top = 48, bottom = 200)) }
        assertEquals(emptyList<String>(), NativeCalls.take())
        repeat(2) { nextFrame(insets(top = 48, bottom = 100)) }
        assertEquals(once("320.0 x 484.0"), NativeCalls.take())
        repeat(2) { nextFrame(insets(top = 48, bottom = 0)) }
        assertEquals(emptyList<String>(), NativeCalls.take())
    }

    @Test
    @Config(qualifiers = "w400dp-h700dp-xhdpi")
    fun aHoldThatStartsInsideALayoutPublishesNoSizeOfThatLayout() {
        createRoot()
        root.ignoresSafeArea = true
        // Its header found the Toolbar before the root was mounted.
        val toolbar = Toolbar(activity)
        root.hostToolbar = toolbar
        mountHeader()
        val (unused, nextFrame) = card { card, params ->
            card.addView(toolbar, LinearLayout.LayoutParams(640, 112))
            val slot = FrameLayout(activity)
            card.addView(slot, params)
            root.mount(slot) { _, _, _ -> }
        }
        unused.visibility = View.GONE
        val bars = insets(top = 0, bottom = 160)
        repeat(3) { nextFrame(bars) }
        assertEquals(320f to 484f, root.viewportDpForTest)
        NativeCalls.take()

        // The card moves down 20dp and grows 10dp: only its layout notices that more of it is covered.
        // What the commit for that flushes hides the header, and with it the Toolbar.
        val inLayout = hideHeaderInNextCommit()
        card.layoutParams = (card.layoutParams as FrameLayout.LayoutParams).apply {
            topMargin += 40
            height += 20
        }
        windowFrames()
        assertEquals(listOf(true), inLayout)
        assertEquals(View.GONE, toolbar.visibility)
        assertEquals(
            listOf("commit 320.0 x 494.0", "commit 320.0 x 550.0", "resize 320.0 x 550.0"),
            NativeCalls.take(),
        )
        assertEquals(550f, root.height / 2f)
    }

    @Test
    @Config(qualifiers = "w400dp-h700dp-xhdpi")
    fun aHeaderHiddenByTheRootsOwnResizePublishesOnlyTheSizeWithoutTheBar() {
        createRoot()
        val (toolbar, nextFrame) = card { card, params -> card.addView(root, params) }
        root.hostToolbar = toolbar
        nextFrame(insets(top = 0))
        mountHeader()
        repeat(2) { nextFrame(insets(top = 0)) }
        assertEquals(320f to 484f, root.viewportDpForTest)
        NativeCalls.take()

        val inLayout = hideHeaderInNextCommit()
        card.layoutParams = card.layoutParams.apply { height += 20 }
        windowFrames()
        assertEquals(listOf(true), inLayout)
        assertEquals(View.GONE, toolbar.visibility)
        assertEquals(
            listOf("commit 320.0 x 494.0", "commit 320.0 x 550.0", "resize 320.0 x 550.0"),
            NativeCalls.take(),
        )
        assertEquals(550f, root.height / 2f)
        assertFalse(root.viewportRequests.awaitingLayout)
    }

    /** Returns whether that commit ran inside a layout of the window. */
    private fun hideHeaderInNextCommit(): List<Boolean> {
        val inLayout = mutableListOf<Boolean>()
        NativeCalls.inNextCommit = {
            inLayout.add(root.isInLayout)
            root.host.batchRegistry.commit { setHeader("hidden") }
        }
        return inLayout
    }

    /** Frames that ViewRootImpl runs itself, with its own rules for a layout requested in a layout. */
    private fun windowFrames() = repeat(5) { shadowOf(activity.mainLooper).idleFor(Duration.ofMillis(16)) }

    private companion object {
        const val WIDTH = 720
    }
}
