@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package com.bakenative.registrymodules

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
import bakenative.app.screenutils.ScreenUtilsModule
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** The end of a root takes back its keep-awake, and only its own (#715). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KeepAwakeRootEndTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    /** Android keeps the screen on for the window's flag or for a visible view that asks for it. */
    private fun staysAwake(): Boolean {
        fun asks(view: View): Boolean = view.visibility == View.VISIBLE &&
            (view.keepScreenOn || (view is ViewGroup && (0 until view.childCount).any { asks(view.getChildAt(it)) }))
        return activity.window.attributes.flags and FLAG_KEEP_SCREEN_ON != 0 || asks(activity.window.decorView)
    }

    private fun ScreenUtilsModule.keepAwake(enabled: Boolean) {
        val done = AtomicBoolean()
        val call = thread {
            invokeAsync("setKeepAwake", enabled)
            done.set(true)
        }
        assertTrue("setKeepAwake($enabled) did not settle", settles { done.get() })
        call.join()
    }

    @Test fun closingTheRootLetsTheScreenSleep() {
        val module = ScreenUtilsModule(activity)
        val root = rootIn(activity).apply { registerModule(module) }
        module.keepAwake(true)
        assertTrue(staysAwake())

        root.destroy()
        root.destroy()

        assertTrue("the screen still stays on", settles { !staysAwake() })
    }

    /** The system takes the whole window down with the Activity, and the root closes on the way. */
    @Test fun theEndOfTheWindowClosesTheRootSafely() {
        val module = ScreenUtilsModule(activity)
        rootIn(activity).registerModule(module)
        module.keepAwake(true)

        activity.windowManager.removeViewImmediate(activity.window.decorView)

        assertTrue("the closed root still asks for the screen", settles { !staysAwake() })
    }

    @Test fun theHostAppsOwnFlagStaysAfterTheRootCloses() {
        activity.window.addFlags(FLAG_KEEP_SCREEN_ON)
        val module = ScreenUtilsModule(activity)
        val root = rootIn(activity).apply { registerModule(module) }
        module.keepAwake(true)

        root.destroy()

        assertFalse("the host app's flag is gone", settles(300) { !staysAwake() })
    }

    @Test fun turningItOffLeavesTheHostAppsOwnFlag() {
        activity.window.addFlags(FLAG_KEEP_SCREEN_ON)
        val module = ScreenUtilsModule(activity)
        val root = rootIn(activity).apply { registerModule(module) }
        module.keepAwake(true)

        module.keepAwake(false)

        assertTrue("the host app's flag is gone", staysAwake())
        root.destroy()
    }

    /** Holds back what the module posts to the main thread, so that a test decides when it runs. */
    private inner class Held {
        private val tasks = LinkedBlockingQueue<() -> Unit>()
        val module = ScreenUtilsModule(activity, runOnMain = { tasks.add(it) })
        val root = rootIn(activity).apply { registerModule(module) }

        /** JavaScript's call, up to the point where it needs the main thread. */
        fun call(method: String, vararg args: Any?): () -> Unit {
            root.call("ScreenUtils", method, *args)
            return checkNotNull(tasks.poll(5, TimeUnit.SECONDS)) { "$method never came to the main thread" }
        }
    }

    @Test fun aCallThatRunsAfterTheRootClosedKeepsNothingOn() {
        val held = Held()
        val keepAwake = held.call("setKeepAwake", true)

        held.root.destroy()
        keepAwake()

        settles(300) { false }
        assertFalse("a closed root keeps the screen on", staysAwake())
    }

    @Test fun aCallFromBeforeAReloadLeavesTheNewKeepAwakeOn() {
        for ((method, args) in listOf("getBrightness" to emptyList(), "setKeepAwake" to listOf(false))) {
            val held = Held()
            val old = held.call(method, *args.toTypedArray())

            held.root.reloadModules()
            held.call("setKeepAwake", true)()
            old()

            assertFalse("the old $method turned it off", settles(300) { !staysAwake() })
            held.root.destroy()
            assertTrue("the screen still stays on", settles { !staysAwake() })
        }
    }

    @Test fun aCallFromBeforeAReloadKeepsNothingOnForTheNewDocument() {
        val held = Held()
        val old = held.call("setKeepAwake", true)

        held.root.reloadModules()
        held.call("getBrightness")()
        old()

        settles(300) { false }
        assertFalse("nobody in the new document asked for this", staysAwake())
        held.root.destroy()
    }

    @Test fun theLastOfTwoRootsLetsTheScreenSleep() {
        val first = ScreenUtilsModule(activity)
        val second = ScreenUtilsModule(activity)
        val root = rootIn(activity).apply { registerModule(first) }
        val other = rootIn(activity).apply { registerModule(second) }
        first.keepAwake(true)
        second.keepAwake(true)

        first.keepAwake(false)
        assertTrue("one root turned off the other's keep-awake", staysAwake())
        first.keepAwake(true)

        root.destroy()
        assertFalse("one root's end turned off the other's keep-awake", settles(300) { !staysAwake() })

        other.destroy()
        assertTrue("the screen still stays on", settles { !staysAwake() })
    }
}
