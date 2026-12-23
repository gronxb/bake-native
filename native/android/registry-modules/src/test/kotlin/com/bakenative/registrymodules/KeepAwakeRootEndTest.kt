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

    /** The call waits for the main thread, so the root can end before it runs. */
    @Test fun aCallThatRunsAfterTheRootClosedKeepsNothingOn() {
        val queued = mutableListOf<() -> Unit>()
        val module = ScreenUtilsModule(activity) { task -> synchronized(queued) { queued += task } }
        val root = rootIn(activity).apply { registerModule(module) }
        val call = thread { runCatching { module.invokeAsync("setKeepAwake", true) } }
        assertTrue(settles { synchronized(queued) { queued.isNotEmpty() } })

        root.destroy()
        // What the end of the root queues itself runs too, in the order it came.
        while (true) (synchronized(queued) { queued.removeFirstOrNull() } ?: break)()
        call.join(5_000)

        assertFalse("the screen stays on for a closed root", staysAwake())
    }
}
