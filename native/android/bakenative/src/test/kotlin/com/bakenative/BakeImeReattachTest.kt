package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.os.Build
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.EditText
import androidx.annotation.RequiresApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.util.ReflectionHelpers
import java.time.Duration

/**
 * For #739: a root that has left its window comes back while the keyboard came or went. The page is right at once,
 * without a movement. These tests have no native instance, so they do not see that leaving the window ends it today
 * (`onDetachedFromWindow` calls `destroy()`). #739 changes that, and then an app sees what is tested here.
 *
 * Below API 30 the planned fix is one Boolean in `BakeImeWatcher`, set in `stop()`. A root that was just added again is
 * not laid out, so `start()` cannot report yet, and its first layout reports with a movement. With the Boolean set, the
 * first report after a layout comes without one and clears it. It has to wait while the root is not laid out or its
 * `BakeImeWindow` is pending. A new root was never stopped, so its first report stays as it is.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = WINDOW_400_BY_800)
class BakeImeReattachTest {
    private val activity: Activity = visibleActivity().get()
    private val decor = activity.window.decorView as ViewGroup
    private val events = mutableListOf<Pair<String, Int>>()
    private var visibleBottom = 800

    @Before
    fun framesComeWithTheClock() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        if (Build.VERSION.SDK_INT >= 30) putInTheKeyboard()
    }

    private fun root(): BakeNativeRootView {
        val root = try {
            BakeNativeRootView.skipNativeInitForTest = true
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        root.imeState.below30.animationsAreOn = { true }
        root.imeState.below30.visibleBottom = VisibleBottom { visibleBottom }
        // First, because in this window the views before it would use up the insets of the keyboard.
        decor.addView(root, 0)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        decor.layout(0, 0, 400, 800)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 200, 40)
        assertTrue(field.requestFocus())
        return root
    }

    /** What the system says of a keyboard of 300 px: insets from Android 11 on, before that the visible frame. */
    private fun keyboard(open: Boolean) {
        visibleBottom = if (open) 500 else 800
        if (Build.VERSION.SDK_INT >= 30) decor.dispatchApplyWindowInsets(WindowInsets.Builder().build())
        aFrame()
    }

    /** Robolectric has no keyboard, so whenever insets come to the window, these are put in their place. */
    @RequiresApi(30)
    private fun putInTheKeyboard() = decor.setOnApplyWindowInsetsListener { _, _ ->
        val ime = WindowInsets.Type.ime()
        val insets = WindowInsets.Builder().setInsets(ime, Insets.of(0, 0, 0, 800 - visibleBottom)).setVisible(ime, visibleBottom < 800).build()
        val attachInfo = ReflectionHelpers.getField<Any>(decor, "mAttachInfo")
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(attachInfo, "mViewRootImpl"), "mLastWindowInsets", insets)
        insets
    }

    private fun aFrame() {
        decor.viewTreeObserver.dispatchOnGlobalLayout()
        decor.viewTreeObserver.dispatchOnPreDraw()
    }

    private fun pass(ms: Long) = repeat((ms / 16).toInt()) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16)) }

    private fun BakeNativeRootView.isOpen() = handleKeyboardModuleCallTyped("isVisible") as Boolean

    /**
     * Takes the root out of its window, runs [away], and adds it again. All that it heard from the leaving on is left in
     * [events]. Leaving may tell it the end of a movement. While it is out, it hears nothing.
     */
    private fun BakeNativeRootView.outWhile(away: () -> Unit) {
        events.clear()
        decor.removeView(this)
        val left = events.toList()
        away()
        pass(400)
        assertEquals("nothing runs for a removed root", left, events)
        decor.addView(this, 0)
        layout(0, 0, 400, 800)
        // The system tells a window its insets again when a view is added.
        keyboard(open = visibleBottom < 800)
        pass(400)
    }

    /** Leaves in the middle of the opening movement, which from Android 11 on is an animation of the system. */
    private fun BakeNativeRootView.startOpening() {
        if (Build.VERSION.SDK_INT >= 30) {
            imeState.imeInsetsGate.prepare(this)
            keyboard(open = true)
            assertTrue(imeState.imeInsetsGate.start(this, 300))
        } else {
            keyboard(open = true)
            pass(48)
            assertTrue("on the way: $events", events.last().first == "move" && events.last().second in 1..299)
        }
    }

    @Test
    fun closedWhileAwayAfterItWasOpen() {
        val root = root()
        keyboard(open = true)
        pass(400)
        assertEquals("didShow" to 300, events.last())
        root.outWhile { keyboard(open = false) }
        assertEquals(listOf("didHide" to 0), events)
        assertEquals(false, root.isOpen())
    }

    @Test
    fun closedWhileAwayAfterItBeganToOpen() {
        val root = root()
        root.startOpening()
        root.outWhile { keyboard(open = false) }
        assertEquals(listOf("didHide" to 0), events.filter { it != "didShow" to 300 })
        assertEquals(false, root.isOpen())
    }

    @Test
    fun openAtTheReturnAfterItBeganToOpen() {
        val root = root()
        val host = hostField()
        root.startOpening()
        root.outWhile { assertTrue(host.requestFocus()) }
        assertEquals(listOf("didShow" to 300), events)
        assertEquals(true, root.isOpen())
    }

    @Test
    fun openedWhileAway() {
        val root = root()
        val host = hostField()
        root.outWhile {
            assertTrue(host.requestFocus())
            keyboard(open = true)
        }
        assertEquals(listOf("didShow" to 300), events)
        assertEquals(true, root.isOpen())
    }

    @Test
    fun withoutAChangeItHearsNothing() {
        val root = root()
        root.outWhile {}
        assertEquals(emptyList<Any>(), events)
        assertEquals(false, root.isOpen())
    }

    /** The keyboard is there for a field of the host. */
    private fun hostField() = EditText(activity).also {
        decor.addView(it)
        it.layout(0, 0, 200, 40)
    }
}
