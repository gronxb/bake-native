package com.bakenative

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.WindowManager.LayoutParams
import org.junit.Assume.assumeTrue

/** Two tests that temporarily change the window arrangement of an Android 9 test emulator. */
internal class Android9Windows(val instrumentation: Instrumentation) {
    init {
        assumeTrue("the Android 9 window manager", Build.VERSION.SDK_INT == 28)
        check(shell("getprop ro.kernel.qemu") == "1") { "SETUP: these tests require a leased Android 9 emulator" }
    }

    fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText().trim() }

    fun main(action: () -> Unit) = instrumentation.runOnMainSync(action)

    fun waitFor(what: String, condition: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + 10000
        var ready = false
        do {
            main { ready = condition() }
            if (ready) return
            SystemClock.sleep(50)
        } while (SystemClock.uptimeMillis() < deadline)
        throw AssertionError(what)
    }

    fun launch(type: Class<out Activity>, flags: Int = 0): Activity =
        instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, type)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or flags)
                .putExtra(ImeTestActivity.MODE, LayoutParams.SOFT_INPUT_ADJUST_RESIZE or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN),
        )

    fun close(activity: Activity) {
        main { if (!activity.isDestroyed) activity.finishAndRemoveTask() }
        waitFor("RESTORE: test activity still present") { activity.isDestroyed }
    }

    fun requirePortrait(activity: Activity) {
        val decor = activity.window.decorView
        waitFor("SETUP: need a full portrait window with focus") {
            !activity.isInMultiWindowMode && decor.hasWindowFocus() && decor.height > decor.width && decor.width > 0
        }
    }

    fun note(message: String) { Log.i("Android9Windows", message) }
}

internal fun View.frameOnScreen(): Rect {
    val at = IntArray(2)
    getLocationOnScreen(at)
    return Rect(at[0], at[1], at[0] + width, at[1] + height)
}
