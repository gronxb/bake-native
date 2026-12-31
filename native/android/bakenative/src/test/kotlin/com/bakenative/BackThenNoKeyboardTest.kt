package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/** Back finds that the window has no keyboard any more, before the page was told. The insets that then come still tell it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = WINDOW_400_BY_800)
class BackThenNoKeyboardTest {
    private val activity: Activity = visibleActivity().get()
    private val events = mutableListOf<Pair<String, Int>>()
    private var height = 0

    @Before
    fun framesComeWithTheClock() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
    }

    private fun insets(height: Int) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, height)).setVisible(WindowInsets.Type.ime(), height > 0).build()

    private fun openPage(): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val decor = activity.window.decorView as ViewGroup
        // Robolectric has no keyboard: whatever insets come to the window, those of the test are put in their place.
        decor.setOnApplyWindowInsetsListener { v, _ -> insets(height).also { setViewRootWindowInsets(v, it) } }
        decor.addView(root, 0, FrameLayout.LayoutParams(400, 800))
        decor.layout(0, 0, 400, 800)
        root.layout(0, 0, 400, 800)
        root.imeState.movement.animationsAreOn = { false }
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        root.closeRequestDispatcherForTest = { 1 }
        tell(root, 300)
        assertEquals("SETUP: open", listOf("didShow" to 300), events)
        events.clear()
        return root
    }

    private fun tell(root: BakeNativeRootView, height: Int) {
        this.height = height
        root.rootView.dispatchApplyWindowInsets(insets(height))
        root.viewTreeObserver.dispatchOnGlobalLayout()
        root.viewTreeObserver.dispatchOnPreDraw()
        repeat(3) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16)) }
    }

    @Test
    fun withoutBackThePageHearsIt() {
        val root = openPage()
        tell(root, 0)
        assertEquals(listOf("didHide" to 0), events)
        root.destroy()
    }

    @Test
    fun afterBackItHearsItToo() {
        val root = openPage()
        height = 0
        setViewRootWindowInsets(root, insets(0))
        root.handleBackPress()
        tell(root, 0)
        assertEquals(listOf("didHide" to 0), events)
        root.destroy()
    }

    @Test
    fun aSecondBackTellsNothingMore() {
        val root = openPage()
        var closeRequests = 0
        root.closeRequestDispatcherForTest = { closeRequests++; 1 }
        height = 0
        setViewRootWindowInsets(root, insets(0))
        root.handleBackPress()
        assertEquals("the page hears it before it is asked to close", listOf("didHide" to 0), events)
        root.handleBackPress()
        assertEquals(listOf("didHide" to 0), events)
        assertEquals("both reach the page", 2, closeRequests)
        root.destroy()
    }

    /** The keyboard did not close after all: the page was told that it had, so it hears that it is there, with its height. */
    @Test
    fun aKeyboardThatIsStillThereIsToldAgain() {
        val root = openPage()
        height = 0
        setViewRootWindowInsets(root, insets(0))
        root.handleBackPress()
        tell(root, 300)
        assertEquals(listOf("didHide" to 0, "didShow" to 300), events)
        assertEquals(true, root.handleKeyboardModuleCallTyped("isVisible"))
        root.destroy()
    }

    /** An animation that still runs says the end itself. */
    @Test
    fun duringAnAnimationBackLeavesTheEndToIt() {
        val root = openPage()
        height = 0
        setViewRootWindowInsets(root, insets(0))
        root.imeState.imeInsetsGate.prepare()
        root.dismissVisibleImeOnBack(hideSoftInput = { false })
        assertEquals(emptyList<Any>(), events)
        assertTrue("the animation is still open", root.imeState.imeInsetsGate.isAnimating)
        root.destroy()
    }

    /** Back, the closing animation of Android and its insets are three messages about one end. Back comes at each step. */
    @Test
    fun withAnAnimationThePageHearsOneEnd() {
        for (at in 0..5) {
            events.clear()
            val root = openPage()
            val hide = WindowInsetsAnimation(WindowInsets.Type.ime(), LinearInterpolator(), 200)
            val steps = mutableListOf<Pair<String, () -> Unit>>(
                "prepare" to { root.dispatchWindowInsetsAnimationPrepare(hide) },
                "insets" to {
                    height = 0
                    root.rootView.dispatchApplyWindowInsets(insets(0))
                    Unit
                },
                "start" to {
                    root.dispatchWindowInsetsAnimationStart(hide, WindowInsetsAnimation.Bounds(Insets.NONE, Insets.of(0, 0, 0, 300)))
                    Unit
                },
                "progress" to {
                    root.dispatchWindowInsetsAnimationProgress(insets(150), listOf(hide))
                    Unit
                },
                "end" to { root.dispatchWindowInsetsAnimationEnd(hide) },
            )
            // The window has no keyboard any more, as Android says when it is asked, and nobody takes the wish to hide it.
            steps.add(at, "Back" to {
                setViewRootWindowInsets(root, insets(0))
                root.dismissVisibleImeOnBack(hideSoftInput = { false })
                Unit
            })
            for ((_, step) in steps) step()
            tell(root, 0)
            val order = steps.joinToString { it.first }
            assertEquals("$order: $events", listOf("didHide" to 0), events.filter { it.first.startsWith("did") })
            root.destroy()
            // The next page is the only one in the window, or this one would hear its keyboard too.
            (root.parent as ViewGroup).removeView(root)
        }
    }
}
