package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.fragment.app.FragmentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeBackDispatcherTest {
    private class FakeOnBackInvokedDispatcher : OnBackInvokedDispatcher {
        val entries = mutableListOf<Pair<Int, OnBackInvokedCallback>>()

        override fun registerOnBackInvokedCallback(priority: Int, callback: OnBackInvokedCallback) {
            entries.removeAll { it.second === callback }
            entries.add(priority to callback)
        }

        override fun unregisterOnBackInvokedCallback(callback: OnBackInvokedCallback) {
            entries.removeAll { it.second === callback }
        }

        fun topCallback(): Pair<Int, OnBackInvokedCallback>? =
            entries.withIndex()
                .maxWithOrNull(compareBy<IndexedValue<Pair<Int, OnBackInvokedCallback>>>({ it.value.first }, { it.index }))
                ?.value

        fun dispatchSystemBack(): Boolean {
            val top = topCallback() ?: return false
            top.second.onBackInvoked()
            return true
        }
    }

    @Test
    fun moduleInterceptionDeliversWindowCloseBeforeHostNavigation() {
        val activity = Robolectric.buildActivity(FragmentActivity::class.java).setup().get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        val events = mutableListOf<String>()
        activity.onBackPressedDispatcher.addCallback(object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { events.add("navigate") }
        })
        root.closeRequestDispatcherForTest = {
            events.add("close")
            root.host.invokeModuleJsiImpl(2, "BakeCloseRequest", "setHasTargets", listOf(false))
            1
        }
        root.host.invokeModuleJsiImpl(1, "BakeCloseRequest", "setHasTargets", listOf(true))
        assertTrue(root.backDispatcher.isInvokedRegistered && root.backDispatcher.isPressedRegistered)
        activity.onBackPressedDispatcher.onBackPressed()
        assertEquals(listOf("close"), events)
        activity.onBackPressedDispatcher.onBackPressed()
        assertEquals(listOf("close", "navigate"), events)
    }

    private fun newTestRoot(activity: Activity): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    @Test
    fun registersOverlayPriorityOnlyWhileAttachedAndTargetsActive() {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        val activity = controller.get()
        val fakeInvoked = FakeOnBackInvokedDispatcher()
        var handled = 0
        var keepOpen = true
        lateinit var dispatcher: BakeBackDispatcher
        dispatcher = BakeBackDispatcher(
            invokedDispatcherProvider = { fakeInvoked },
            pressedDispatcherProvider = { activity.onBackPressedDispatcher },
            onBackInvoked = {
                handled++
                if (!keepOpen) dispatcher.setHasTargets(false)
                true
            },
            sdkInt = 36,
        )

        // Idle: nothing registered so predictive back stays enabled.
        dispatcher.onAttached()
        assertFalse(dispatcher.isInvokedRegistered)
        assertFalse(dispatcher.isPressedRegistered)
        assertFalse(activity.onBackPressedDispatcher.hasEnabledCallbacks())
        assertTrue(fakeInvoked.entries.isEmpty())

        // Opening a CloseWatcher/overlay registers at PRIORITY_OVERLAY.
        dispatcher.setHasTargets(true)
        assertTrue(dispatcher.isInvokedRegistered)
        assertTrue(dispatcher.isPressedRegistered)
        assertEquals(1, fakeInvoked.entries.size)
        assertEquals(OnBackInvokedDispatcher.PRIORITY_OVERLAY, fakeInvoked.entries[0].first)

        // First back is prevented/kept: callback stays registered.
        assertTrue(fakeInvoked.dispatchSystemBack())
        assertEquals(1, handled)
        assertTrue(dispatcher.isInvokedRegistered)

        // Second back closes the last target: callbacks unregister immediately.
        keepOpen = false
        assertTrue(fakeInvoked.dispatchSystemBack())
        assertEquals(2, handled)
        assertFalse(dispatcher.isInvokedRegistered)
        assertFalse(dispatcher.isPressedRegistered)
        assertFalse(activity.onBackPressedDispatcher.hasEnabledCallbacks())
        assertTrue(fakeInvoked.entries.isEmpty())

        // Re-opening then detaching cleans up without leaks.
        dispatcher.setHasTargets(true)
        assertTrue(dispatcher.isInvokedRegistered)
        dispatcher.onDetached()
        assertFalse(dispatcher.isInvokedRegistered)
        assertFalse(dispatcher.isPressedRegistered)
        assertTrue(fakeInvoked.entries.isEmpty())
    }

    @Test
    fun overlayPriorityBeatsDefaultSystemCallbacksOnPredictiveBack() {
        val fakeInvoked = FakeOnBackInvokedDispatcher()
        val events = mutableListOf<String>()
        fakeInvoked.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {
            events.add("host-default")
        }

        lateinit var dispatcher: BakeBackDispatcher
        dispatcher = BakeBackDispatcher(
            invokedDispatcherProvider = { fakeInvoked },
            pressedDispatcherProvider = { null },
            onBackInvoked = {
                events.add("bake-close-watcher")
                dispatcher.setHasTargets(false)
                true
            },
            sdkInt = 36,
        )
        dispatcher.onAttached()
        dispatcher.setHasTargets(true)

        // First system back hits PRIORITY_OVERLAY (BakeNativeRootView) before PRIORITY_DEFAULT.
        assertTrue(fakeInvoked.dispatchSystemBack())
        assertEquals(listOf("bake-close-watcher"), events)

        // Second system back falls through to PRIORITY_DEFAULT now that no target remains.
        assertTrue(fakeInvoked.dispatchSystemBack())
        assertEquals(listOf("bake-close-watcher", "host-default"), events)
    }

    @Test
    fun closeTargetBeatsPushedScreenStackAndSecondTabBeforePopping() {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        val activity = controller.get()
        val root = newTestRoot(activity)
        activity.setContentView(root)
        root.layout(0, 0, 1080, 2400)

        val views = mutableMapOf<String, View>()
        val popped = mutableListOf<String>()
        val first = BakeView(activity).also { root.pageScrollView.addView(it); it.applyFrame(0, 0, 1080, 2400) }
        val detail = BakeView(activity).also { root.pageScrollView.addView(it); it.applyFrame(0, 0, 1080, 2400) }
        views["bn-screen-0"] = first
        views["detail"] = detail

        val stack = BakeScreenStack(activity, root, views::get, popped::add)
        assertEquals(true, stack.call("push", listOf("detail", "default", emptyMap<String, Any>())))
        shadowOf(Looper.getMainLooper()).idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(1, activity.supportFragmentManager.backStackEntryCount)

        // Simulate JS CloseWatcher opening on the pushed screen via BakeViewHost module bridge.
        var closeWatcherConsumed = 0
        root.backPressOverrideForTest = {
            closeWatcherConsumed++
            root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(false))
            true
        }
        root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(true))
        assertTrue(root.backDispatcher.isInvokedRegistered)
        assertTrue(root.backDispatcher.isPressedRegistered)

        // First back closes the watcher; the pushed screen remains on the Fragment back stack.
        activity.onBackPressedDispatcher.onBackPressed()
        shadowOf(Looper.getMainLooper()).idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(1, closeWatcherConsumed)
        assertEquals(1, activity.supportFragmentManager.backStackEntryCount)
        assertTrue(popped.isEmpty())
        assertFalse(root.backDispatcher.isInvokedRegistered)
        assertFalse(root.backDispatcher.isPressedRegistered)

        // Second back pops the pushed Fragment screen.
        activity.onBackPressedDispatcher.onBackPressed()
        shadowOf(Looper.getMainLooper()).idleFor(500, TimeUnit.MILLISECONDS)
        assertEquals(0, activity.supportFragmentManager.backStackEntryCount)
        assertEquals(listOf("detail"), popped)
    }

    @Test
    fun plainActivityWithoutComponentActivityStillRegistersOnBackInvokedDispatcher() {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity = controller.get()
        val root = newTestRoot(activity)
        val container = FrameLayout(activity)
        container.addView(root)
        activity.setContentView(container)

        assertFalse(root.backDispatcher.isInvokedRegistered)
        assertFalse(root.backDispatcher.isPressedRegistered)

        root.host.invokeModule("BakeCloseRequest", "setHasTargets", listOf(true))
        assertTrue(root.backDispatcher.isInvokedRegistered)
        assertFalse(root.backDispatcher.isPressedRegistered)

        root.destroy()
        assertFalse(root.backDispatcher.isInvokedRegistered)
    }

    @Test
    fun staleTargetReturningFalseUnregistersAndForwardsBackOnce() {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        val activity = controller.get()
        val fakeInvoked = FakeOnBackInvokedDispatcher()
        var fallbackHostCalled = 0
        activity.onBackPressedDispatcher.addCallback(
            object : androidx.activity.OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    fallbackHostCalled++
                }
            },
        )
        var calls = 0
        val dispatcher = BakeBackDispatcher(
            invokedDispatcherProvider = { fakeInvoked },
            pressedDispatcherProvider = { activity.onBackPressedDispatcher },
            onBackInvoked = {
                calls++
                false
            },
            sdkInt = 36,
        )
        dispatcher.onAttached()
        dispatcher.setHasTargets(true)

        assertTrue(fakeInvoked.dispatchSystemBack())
        assertEquals(1, calls)
        assertEquals(1, fallbackHostCalled)
        assertFalse(dispatcher.isInvokedRegistered)
        assertFalse(dispatcher.isPressedRegistered)
    }

    @Test
    fun preApi33SkipsOnBackInvokedDispatcherAndUsesPressedDispatcher() {
        val controller = Robolectric.buildActivity(FragmentActivity::class.java).setup()
        val activity = controller.get()
        val fakeInvoked = FakeOnBackInvokedDispatcher()
        var handled = 0
        lateinit var dispatcher: BakeBackDispatcher
        dispatcher = BakeBackDispatcher(
            invokedDispatcherProvider = { fakeInvoked },
            pressedDispatcherProvider = { activity.onBackPressedDispatcher },
            onBackInvoked = {
                handled++
                dispatcher.setHasTargets(false)
                true
            },
            sdkInt = 32,
        )
        dispatcher.onAttached()
        dispatcher.setHasTargets(true)

        assertFalse(dispatcher.isInvokedRegistered)
        assertTrue(dispatcher.isPressedRegistered)
        assertTrue(fakeInvoked.entries.isEmpty())

        activity.onBackPressedDispatcher.onBackPressed()
        assertEquals(1, handled)
        assertFalse(dispatcher.isPressedRegistered)
    }
}
