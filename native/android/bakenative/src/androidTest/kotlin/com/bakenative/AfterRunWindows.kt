package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.view.View
import android.view.WindowManager.LayoutParams
import androidx.test.platform.app.InstrumentationRegistry
import java.io.Closeable
import org.junit.Assume.assumeTrue

/** Helpers for the temporary Android host checks. Run shell work on the instrumentation thread. */
internal class AfterRunWindows {
    val instrumentation = InstrumentationRegistry.getInstrumentation()

    fun requireWindowApi() {
        assumeTrue("Window and Back checks target API 28 and 34", Build.VERSION.SDK_INT == 28 || Build.VERSION.SDK_INT == 34)
    }

    fun <T> main(read: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(read) }
        return checkNotNull(result).getOrThrow()
    }

    fun shell(command: String) =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText().trim() }

    fun await(what: String, read: () -> Pair<Boolean, String>) {
        val end = SystemClock.uptimeMillis() + 8000
        do {
            val (ready, state) = read()
            if (ready) return
            if (SystemClock.uptimeMillis() >= end) throw AssertionError("$what: $state")
            SystemClock.sleep(50)
        } while (true)
    }

    fun task(type: Class<out Activity>, mode: Int = LayoutParams.SOFT_INPUT_ADJUST_RESIZE, run: (Activity) -> Unit) {
        val activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, type)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK)
                .putExtra(ImeTestActivity.MODE, mode or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN),
        )
        Closeable {
            main { if (!activity.isDestroyed) activity.finishAndRemoveTask() }
            await("RESTORE: task closed") { main { activity.isDestroyed to type.simpleName } }
        }.use {
            await("SETUP: window focus") {
                main {
                    val view = activity.window.decorView
                    (view.hasWindowFocus() && view.width > 0 && view.height > 0) to
                        "focus=${view.hasWindowFocus()} frame=${view.afterRunFrame()}"
                }
            }
            run(activity)
        }
    }

    fun withKeyboard(run: () -> Unit) {
        check(shell("getprop ro.kernel.qemu") == "1") { "SETUP: leased emulator required" }
        val key = "show_ime_with_hard_keyboard"
        val old = shell("settings get secure $key")
        check(old in listOf("1", "0", "null")) { "SETUP: $key=$old" }
        val ime = shell("settings get secure default_input_method")
        check("inputmethod.latin" in ime) { "SETUP: need the on-screen Latin keyboard" }
        Closeable {
            if (old != "1") shell(if (old == "null") "settings delete secure $key" else "settings put secure $key $old")
            check(shell("settings get secure $key") == old) { "RESTORE: $key" }
            check(shell("settings get secure default_input_method") == ime) { "RESTORE: IME changed" }
            await("RESTORE: keyboard closed") {
                val hidden = "mInputShown=false" in shell("dumpsys input_method")
                hidden to "hidden=$hidden"
            }
        }.use {
            if (old != "1") shell("settings put secure $key 1")
            check(shell("settings get secure $key") == "1") { "SETUP: $key" }
            run()
        }
    }
}

internal fun View.afterRunFrame(): Rect {
    val at = IntArray(2)
    getLocationOnScreen(at)
    return Rect(at[0], at[1], at[0] + width, at[1] + height)
}
