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
        activity.setContentView(FrameLayout(activity).apply { addView(column, FrameLayout.LayoutParams(WIDTH, 1160)) })
        return {
            val covered = toolbar.visibility != View.GONE
            frame(column, insets(if (covered) 0 else 48), 1160)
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
    fun aRootDetachedWhileItsSizeIsHeldLeavesNothingOnTheWindow() {
        val nextFrame = toolbarHost(ignoresSafeArea = false)
        nextFrame()
        val window = activity.window.decorView.viewTreeObserver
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

    private companion object {
        const val WIDTH = 720
    }
}
