package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.os.Build
import android.os.Looper
import android.view.View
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
 * The keyboard comes or goes while a page is hidden. The page is right when it is shown again, without a movement.
 * A page that leaves its window is not here: that ends it, see `onDetachedFromWindow`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = WINDOW_400_BY_800)
class BakeImeReturnTest {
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
        root.imeState.movement.animationsAreOn = { true }
        // The system has nothing else to say here. [BakeImeResizeTest] has a window that is behind.
        root.imeState.below30.layOutAgain = {
            root.reportImeBelow30(it)
            true
        }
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

    /** Hides the page, runs [away], and shows it again. All that it heard from the hiding on is left in [events]. */
    private fun BakeNativeRootView.hiddenWhile(how: Int, away: () -> Unit) {
        events.clear()
        visibility = how
        away()
        pass(400)
        visibility = View.VISIBLE
        aFrame()
        pass(400)
    }

    @Test
    fun aKeyboardThatClosedMeanwhileIsClosedAtOnce() {
        for (how in HIDDEN) {
            val root = root()
            keyboard(open = true)
            pass(400)
            assertEquals("didShow" to 300, events.last())
            root.hiddenWhile(how) { keyboard(open = false) }
            assertEquals(listOf("didHide" to 0), events)
            assertEquals(false, root.isOpen())
            decor.removeView(root)
        }
    }

    @Test
    @Config(sdk = [28, 29])
    fun aPageHiddenOnTheWayUpIsToldOnlyTheEnd() {
        for (how in HIDDEN) for (closes in listOf(true, false)) {
            val root = root()
            keyboard(open = true)
            pass(48)
            assertTrue("on the way: $events", events.last().first == "move" && events.last().second in 1..299)
            root.hiddenWhile(how) { if (closes) keyboard(open = false) }
            assertEquals(listOf(if (closes) "didHide" to 0 else "didShow" to 300), events)
            assertEquals(!closes, root.isOpen())
            keyboard(open = false)
            pass(400)
            decor.removeView(root)
        }
    }

    /** The keyboard is there for a field of the host. */
    @Test
    fun aKeyboardThatOpenedMeanwhileIsOpenAtOnce() {
        for (how in HIDDEN) {
            val root = root()
            val host = EditText(activity).also { decor.addView(it); it.layout(0, 0, 200, 40) }
            root.hiddenWhile(how) {
                assertTrue(host.requestFocus())
                keyboard(open = true)
            }
            assertEquals(listOf("didShow" to 300), events)
            assertEquals(true, root.isOpen())
            keyboard(open = false)
            pass(400)
            decor.removeView(root)
            decor.removeView(host)
        }
    }

    @Test
    fun withoutAChangeAPageHearsNothing() {
        for (how in HIDDEN) for (open in listOf(false, true)) {
            val root = root()
            keyboard(open)
            pass(400)
            root.hiddenWhile(how) {}
            assertEquals("open=$open", emptyList<Any>(), events)
            assertEquals(open, root.isOpen())
            keyboard(open = false)
            pass(400)
            decor.removeView(root)
        }
    }

    /** Only what happened while the page was away comes without a movement. */
    @Test
    @Config(sdk = [28, 29])
    fun theNextChangeAfterTheReturnMovesAgain() {
        val root = root()
        root.hiddenWhile(View.INVISIBLE) {}
        assertTrue((root.pageScrollView.getChildAt(root.pageScrollView.childCount - 1) as EditText).requestFocus())
        keyboard(open = true)
        pass(400)
        assertEquals("willShow" to 0, events.first())
        assertEquals("didShow" to 300, events.last())
        assertTrue("frames: $events", events.count { it.first == "move" } >= 3)
        decor.removeView(root)
    }

    private companion object {
        val HIDDEN = listOf(View.INVISIBLE, View.GONE)
    }
}
