package com.bakenative

import android.os.Bundle
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentManager
import androidx.transition.Transition
import androidx.transition.TransitionManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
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

/** Roots with a screen stack in a real activity, without a document, and frames that follow the clock. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35])
abstract class StackTestBase {
    /** The stages that a test has not destroyed. One that it did destroy is not held here: a test looks for leaks. */
    private val stages = ArrayList<Stage>()

    /** With [saved], the activity is created again and waits for [start]. */
    internal inner class Stage(saved: Bundle? = null) {
        val controller = withVisibleWindows {
            Robolectric.buildActivity(FragmentActivity::class.java).also {
                if (saved == null) it.setup() else it.create(saved)
            }
        }
        val activity: FragmentActivity = controller.get()
        val manager = activity.supportFragmentManager
        val window = FrameLayout(activity).also {
            it.id = View.generateViewId()
            activity.setContentView(it)
        }

        init {
            stages.add(this)
        }

        /** Ends the activity from any state. */
        fun destroy() {
            stages.remove(this)
            controller.close()
        }

        fun start() = withVisibleWindows { controller.start().resume().visible() }

        /** The app leaves the screen and returns. The system also hides the view of the window meanwhile. */
        fun background(meanwhile: () -> Unit = {}) {
            controller.pause().stop()
            activity.window.decorView.visibility = View.INVISIBLE
            meanwhile()
            controller.start().resume()
            activity.window.decorView.visibility = View.VISIBLE
        }

        fun stopAndSaveState() = Bundle().also {
            controller.pause().stop().saveInstanceState(it)
            assertTrue("SETUP: the state is not saved", manager.isStateSaved)
        }
    }

    internal val stage = Stage()
    internal val manager = stage.manager
    private val main = shadowOf(Looper.getMainLooper())

    /** Frames come with the clock. By default Robolectric runs a whole animation at the first `idle`. */
    @Before
    fun framesFollowTheClock() {
        forgetOtherTests()
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        frames(100)
        assertVisible(stage.window)
    }

    /**
     * An activity that a test leaves open stays in memory until the JVM ends, with its views and its theme. The roots are
     * not destroyed first: the activity alone has to end the stacks.
     */
    @After
    fun leaveNothingBehind() {
        val left = stages.toList()
        val ending = liveStacks().filter { stack -> left.any { it.activity === stack.activity } }
        left.forEach { it.destroy() }
        forgetOtherTests()
        val live = liveStacks()
        assertEquals("stacks that outlive their activity", emptyList<Any>(), ending.filter { stack -> live.any { it === stack } })
    }

    private fun liveStacks(): List<Fragment> =
        (BakeStackFragment::class.java.getDeclaredField("stacks").apply { isAccessible = true }.get(null) as List<*>)
            .map { it as Fragment }

    /** AndroidX keeps running animations per thread, and Robolectric does not reset them. */
    private fun forgetOtherTests() {
        for ((owner, name) in listOf(
            Transition::class.java to "sRunningAnimators",
            TransitionManager::class.java to "sRunningTransitions",
            Class.forName("androidx.dynamicanimation.animation.AnimationHandler") to "sAnimatorHandler",
        )) (owner.getDeclaredField(name).apply { isAccessible = true }.get(null) as ThreadLocal<*>).remove()
    }

    internal fun frames(ms: Long) = repeat((ms / FRAME.toMillis()).toInt()) { main.idleFor(FRAME) }

    /** A root without a document. Its stack is wired as `BakeNativeScreen.installStack` does it. */
    internal inner class Screen(private val place: Stage = stage, viewId: Int = View.NO_ID) {
        private val activity = place.activity
        val root: BakeNativeRootView
        val views = HashMap<String, View>()
        val entered = ArrayList<String>()
        val popped = ArrayList<String>()
        val prevented = ArrayList<String>()

        /** The pages that the header followed, in this order. */
        val headerPages = ArrayList<View?>()
        private var content: BakeView
        private val stack: BakeScreenStack

        init {
            BakeNativeRootView.skipNativeInitForTest = true
            root = try {
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            root.id = viewId
            content = newContent()
            stack = BakeScreenStack(
                activity, root, views::get, popped::add, entered::add,
                onPageChanged = {
                    headerPages.add(it)
                    root.showScreenHeader(it)
                },
                onTabBarHostChanged = root::setTabBarHostView,
                onBackToFirstTab = root::selectFirstTab,
                onSyncPageHeader = root::syncPageHeader,
                prevented = prevented::add,
            )
            root.screenStack = stack
        }

        /** What JavaScript sends for a stack with this `stackId`. */
        fun inStack(id: String, action: String, payload: Map<String, Any> = emptyMap()): Any =
            stack.call("stack", listOf(id, action, payload))

        /** The slot of a new stack inside [page], as `<ScreenStack stackId>` in a page makes it, and its first page. */
        fun addStack(id: String, page: String): ViewGroup = addSlot(id, views.getValue(page) as ViewGroup)

        /** The view of a page of the stack [id]. JavaScript puts it into the slot, and the stack takes it at the push. */
        fun addPage(id: String, key: String) = addTo(views.getValue("bn-tab-$id") as ViewGroup).also { views[key] = it }

        /** Pushes a page into the stack [id]. */
        fun pushIn(id: String, key: String) = apply {
            if (key !in views) addPage(id, key)
            assertEquals("SETUP: push $key", true, inStack(id, "push", mapOf("key" to key, "template" to "default")))
            frames(1000)
            assertTrue("SETUP: $key never entered", key in entered)
        }

        private fun BakeView.sized() = apply { applyFrame(0, 0, 320, 470) }
        private fun addTo(parent: ViewGroup) = BakeView(activity).also { parent.addView(it) }.sized()

        private fun newContent() = BakeView(activity).also { root.pageScrollView.addView(it) }.sized().also {
            views["bn-screen-0"] = addTo(it)
        }

        /** The dev reload: the same root and stack, a new document. The old JavaScript ends without a word. */
        fun reload() = apply {
            root.releaseDocumentChrome()
            root.pageScrollView.removeView(content)
            views.clear()
            entered.clear()
            content = newContent()
            frames(100)
        }

        fun show() = apply {
            place.window.addView(root, FrameLayout.LayoutParams(320, 470))
            frames(100)
        }

        /** What the state machine of `@bake-native/screens` sends for an entry with `preventDismiss`. */
        fun protect(key: String, on: Boolean = true) = apply { stack.call("preventDismiss", listOf(key, on)) }

        fun protectInTab(key: String, on: Boolean = true, id: String = "home") = apply {
            stack.call("stack", listOf(id, "preventDismiss", mapOf("key" to key, "on" to on)))
        }

        /** The app takes the top page out of its list. */
        fun popByApp() = stack.call("pop", emptyList())

        /** The back button of the header. */
        fun popByHeader() = stack.popActive()

        fun push(key: String) = apply {
            views[key] = addTo(content)
            assertEquals("SETUP: push $key", true, stack.call("push", listOf(key, "default", emptyMap<String, Any>())))
            frames(1000)
        }

        fun startPush(key: String) {
            views[key] = addTo(content)
            assertEquals("SETUP: push $key", true, stack.call("push", listOf(key, "default", emptyMap<String, Any>())))
        }

        val pageCount get() = stack.pageManager?.backStackEntryCount ?: 0

        fun pushed(key: String) = push(key).also { assertTrue("SETUP: $key never entered", key in entered) }

        /** A tab with one pushed page. */
        fun tabWithAPage() = apply {
            val slot = addTab()
            activateTab()
            frames(100)
            assertTrue("SETUP: no tab", allFragments(place.manager).any { it is BakeTabFragment })
            views["inTab"] = addTo(slot)
            val page = mapOf("key" to "inTab", "template" to "default")
            assertEquals("SETUP: push in the tab", true, stack.call("stack", listOf("home", "push", page)))
            frames(1000)
            assertTrue("SETUP: the page in the tab never entered", "inTab" in entered)
        }

        fun addTab(id: String = "home"): ViewGroup = addSlot(id, content)

        private fun addSlot(id: String, parent: ViewGroup): ViewGroup = addTo(parent).also {
            views["bn-tab-$id"] = it
            views["bn-root-$id"] = addTo(it)
        }

        fun activateTab(id: String = "home"): Any = stack.call("stack", listOf(id, "activate"))

        /** Something of JavaScript that Back closes, as `<Modal>` and `CloseWatcher` report it. Counts the closings. */
        fun openModal() {
            root.backPressOverrideForTest = {
                modalsClosed++
                closeTargets(false)
                true
            }
            closeTargets(true)
        }

        var modalsClosed = 0
            private set

        private fun closeTargets(open: Boolean) = root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(open))

        fun shows(key: String) = views.getValue(key).isAttachedToWindow
        fun leave() = place.window.removeView(root)
    }

    /** With those inside the fragments of the host. */
    internal fun allFragments(manager: FragmentManager): List<Fragment> =
        manager.fragments.flatMap { listOf(it) + allFragments(it.childFragmentManager) }

    internal fun back() {
        stage.activity.onBackPressedDispatcher.onBackPressed()
        frames(2000)
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
    }
}
