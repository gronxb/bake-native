package com.bakenative

import android.os.Bundle
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.transition.Transition
import androidx.transition.TransitionManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.lang.ref.WeakReference
import java.time.Duration

/** A fragment of the host app that shows one root. */
internal class StackDestroyHost : Fragment() {
    var root: BakeNativeRootView? = null
    var destroysItsRoot = false

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View =
        FrameLayout(requireContext()).apply { addView(root) }

    override fun onDestroyView() {
        if (destroysItsRoot) root?.destroy()
        root = null
        super.onDestroyView()
    }
}

/**
 * The end of a root that has a screen stack, while its activity lives on (#761). The pages are fragments, so
 * the `FragmentManager` of the activity can keep them, and the root with them, after `destroy()`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35])
class StackDestroyTest {
    private class Stage {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        val activity: FragmentActivity = controller.get()
        val manager = activity.supportFragmentManager
        val window = FrameLayout(activity).also {
            it.id = View.generateViewId()
            activity.setContentView(it)
        }

        fun stopAndSaveState() {
            controller.pause().stop().saveInstanceState(Bundle())
            assertTrue("SETUP: the state is not saved", manager.isStateSaved)
        }
    }

    private val stage = Stage()
    private val manager = stage.manager
    private val main = shadowOf(Looper.getMainLooper())

    /** Frames come with the clock. By default Robolectric runs a whole animation at the first `idle`. */
    @Before
    fun framesFollowTheClock() {
        forgetOtherTests()
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        frames(100)
    }

    @After
    fun leaveNothingBehind() = forgetOtherTests()

    /** AndroidX keeps running animations per thread, and Robolectric does not reset them. */
    private fun forgetOtherTests() {
        for ((owner, name) in listOf(
            Transition::class.java to "sRunningAnimators",
            TransitionManager::class.java to "sRunningTransitions",
            Class.forName("androidx.dynamicanimation.animation.AnimationHandler") to "sAnimatorHandler",
        )) (owner.getDeclaredField(name).apply { isAccessible = true }.get(null) as ThreadLocal<*>).remove()
    }

    private fun frames(ms: Long) = repeat((ms / FRAME.toMillis()).toInt()) { main.idleFor(FRAME) }

    /** A root without a document. Its stack is wired as `BakeNativeScreen.installStack` does it. */
    private inner class Screen(private val place: Stage = stage) {
        private val activity = place.activity
        val root: BakeNativeRootView
        val views = HashMap<String, View>()
        val entered = ArrayList<String>()
        val popped = ArrayList<String>()
        private val content: BakeView
        private val stack: BakeScreenStack

        init {
            BakeNativeRootView.skipNativeInitForTest = true
            root = try {
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            content = BakeView(activity).also { root.pageScrollView.addView(it) }.sized()
            views["bn-screen-0"] = addTo(content)
            stack = BakeScreenStack(
                activity, root, views::get, popped::add, entered::add,
                onPageChanged = root::showScreenHeader,
                onTabBarHostChanged = root::setTabBarHostView,
                onBackToFirstTab = root::selectFirstTab,
                onSyncPageHeader = root::syncPageHeader,
            )
            root.screenStack = stack
        }

        private fun BakeView.sized() = apply { applyFrame(0, 0, 320, 470) }
        private fun addTo(parent: ViewGroup) = BakeView(activity).also { parent.addView(it) }.sized()

        fun show() = apply {
            place.window.addView(root, FrameLayout.LayoutParams(320, 470))
            frames(100)
        }

        fun push(key: String) = apply {
            views[key] = addTo(content)
            assertEquals("SETUP: push $key", true, stack.call("push", listOf(key, "default", emptyMap<String, Any>())))
            frames(1000)
        }

        fun pushed(key: String) = push(key).also { assertTrue("SETUP: $key never entered", key in entered) }

        /** A tab with one pushed page. */
        fun tabWithAPage() = apply {
            val slot = addTo(content)
            views["bn-tab-home"] = slot
            views["bn-root-home"] = addTo(slot)
            stack.call("stack", listOf("home", "activate"))
            frames(100)
            assertTrue("SETUP: no tab", place.manager.fragments.any { it is BakeTabFragment })
            views["inTab"] = addTo(slot)
            val page = mapOf("key" to "inTab", "template" to "default")
            assertEquals("SETUP: push in the tab", true, stack.call("stack", listOf("home", "push", page)))
            frames(1000)
            assertTrue("SETUP: the page in the tab never entered", "inTab" in entered)
        }

        fun shows(key: String) = views.getValue(key).isAttachedToWindow
        fun leave() = place.window.removeView(root)
    }

    /** [scenario] runs in a frame of its own, so no local keeps the root. The activity lives on. */
    private fun assertFreedAfter(scenario: () -> Screen) {
        val root = referenceAfter(scenario)
        frames(4000)
        assertEquals("held after its end", emptyList<String>(), stillHeld(mapOf("root" to root)))
    }

    private fun referenceAfter(scenario: () -> Screen) = WeakReference<Any>(scenario().root)

    /** The other tests stand on this: nothing but the stack keeps a root in a living activity. */
    @Test
    fun withoutAPushedPageItIsFreed() = assertFreedAfter {
        Screen().show().apply {
            root.destroy()
            leave()
        }
    }

    @Test
    fun withAPushedPageItIsFreed() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            root.destroy()
            leave()
        }
    }

    @Test
    fun destroyedAfterItLeftTheWindow() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            leave()
            frames(100)
            root.destroy()
        }
    }

    @Test
    fun destroyedAfterTheStateWasSaved() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            stage.stopAndSaveState()
            root.destroy()
            leave()
        }
    }

    /** Else the user has to press Back once for each page that is not there any more. */
    @Test
    fun noPageStaysOnTheBackStackWhenTheActivityReturns() {
        Screen().show().pushed("a").apply {
            stage.stopAndSaveState()
            root.destroy()
            leave()
        }
        stage.controller.start().resume()
        frames(1000)
        assertEquals("entries on the back stack", 0, manager.backStackEntryCount)
    }

    @Test
    fun destroyedTwiceWithoutAPushedPage() = assertFreedAfter {
        Screen().show().apply {
            root.destroy()
            root.destroy()
            leave()
            root.destroy()
        }
    }

    @Test
    fun destroyedTwiceWithAPushedPage() = assertFreedAfter {
        Screen().show().pushed("a").apply {
            root.destroy()
            root.destroy()
            leave()
            root.destroy()
        }
    }

    @Test
    fun withATabItIsFreed() = assertFreedAfter {
        Screen().show().tabWithAPage().apply {
            root.destroy()
            leave()
        }
    }

    @Test
    fun withATabDestroyedAfterTheStateWasSaved() = assertFreedAfter {
        Screen().show().tabWithAPage().apply {
            stage.stopAndSaveState()
            root.destroy()
            leave()
        }
    }

    /** What waits for the return of the host must end with it. */
    @Test
    fun theHostNeverStartsAgain() {
        val held = closeWithoutReturn()
        frames(4000)
        assertEquals("held after the activity's end", emptyList<String>(), stillHeld(held))
    }

    private fun closeWithoutReturn(): Map<String, WeakReference<out Any>> {
        val other = Stage()
        frames(100)
        val screen = Screen(other).show().pushed("a")
        other.stopAndSaveState()
        screen.root.destroy()
        other.controller.destroy()
        return mapOf("root" to WeakReference(screen.root), "activity" to WeakReference(other.activity))
    }

    /** What the host's own `commitNow()` throws when it removes the fragment that shows the root. */
    private fun removeHost(destroysItsRoot: Boolean, fill: Screen.() -> Unit): String? {
        val screen = Screen()
        val host = StackDestroyHost().also {
            it.root = screen.root
            it.destroysItsRoot = destroysItsRoot
        }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        assertTrue("SETUP: the root is not in the window", screen.root.isAttachedToWindow)
        screen.fill()
        val thrown = runCatching { manager.beginTransaction().remove(host).commitNow() }.exceptionOrNull()
        frames(1000)
        if (thrown == null) assertTrue("SETUP: the root is still in the window", !screen.root.isAttachedToWindow)
        return thrown?.toString()
    }

    @Test
    fun aHostCanRemoveItsFragmentWithARoot() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = true) {})
    }

    @Test
    fun aHostCanRemoveItsFragmentWithAPushedPage() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = true) { pushed("a") })
    }

    @Test
    fun aRootIsFreedWhenItsHostFragmentEnds() = assertFreedAfter {
        val screen = Screen()
        val host = StackDestroyHost().also {
            it.root = screen.root
            it.destroysItsRoot = true
        }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        screen.pushed("a")
        manager.beginTransaction().remove(host).commitNow()
        screen
    }

    @Test
    fun aHostCanRemoveItsFragmentWithARootThatHasTabs() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = false) { tabWithAPage() })
        assertTrue("a tab is left", manager.fragments.none { it is BakeTabFragment })
    }

    @Test
    fun aHostCanDestroyARootThatHasTabsInOnDestroyView() {
        assertEquals("thrown", null, removeHost(destroysItsRoot = true) { tabWithAPage() })
        assertTrue("a tab is left", manager.fragments.none { it is BakeTabFragment })
    }

    /** Page a, then the host's own entry: Back never skips one, and never takes the host's first. */
    @Test
    fun backPopsThePageAndThenGoesToTheHost() {
        val screen = Screen()
        val host = StackDestroyHost().also { it.root = screen.root }
        manager.beginTransaction().add(stage.window.id, host).addToBackStack("host").commit()
        frames(100)
        screen.pushed("a")
        assertEquals("SETUP: primary navigation fragment", null, manager.primaryNavigationFragment)
        back()
        assertEquals("popped by the first Back", listOf("a"), screen.popped.toList())
        assertTrue("the first Back also closed the host's fragment", host.isAdded)
        back()
        assertTrue("the second Back did not reach the host", !host.isAdded)
    }

    private fun back() {
        stage.activity.onBackPressedDispatcher.onBackPressed()
        frames(2000)
    }

    @Test
    fun aHiddenHostFragmentComesBackWithItsPage() {
        val screen = Screen()
        val host = StackDestroyHost().also { it.root = screen.root }
        manager.beginTransaction().add(stage.window.id, host).commitNow()
        frames(100)
        screen.pushed("a")
        manager.beginTransaction().hide(host).addToBackStack("other").commit()
        frames(1000)
        assertTrue("SETUP: the host is not hidden", host.isHidden)
        back()
        assertTrue("SETUP: the host is still hidden", !host.isHidden)
        assertTrue("page a is gone", screen.shows("a"))
        back()
        assertEquals("popped by the next Back", listOf("a"), screen.popped.toList())
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
    }
}
