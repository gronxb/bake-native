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
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import java.io.Closeable
import org.junit.Assume.assumeTrue

/** Two tests that temporarily change the window arrangement of an Android 9 test emulator. */
internal class Android9Windows(val instrumentation: Instrumentation) {
    init {
        assumeTrue("the Android 9 window manager", Build.VERSION.SDK_INT == 28)
        val emulator = shell("getprop ro.kernel.qemu")
        check(emulator == "1") { "SETUP: need an emulator, ro.kernel.qemu=$emulator" }
    }

    fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText().trim() }

    fun main(action: () -> Unit) = instrumentation.runOnMainSync(action)

    fun waitFor(what: String, ms: Long = 10000, sample: () -> Pair<Boolean, String>) =
        waitForSample(what, ms) {
            lateinit var result: Pair<Boolean, String>
            main { result = sample() }
            result
        }

    /** Shell reads stay on the instrumentation thread. Report exactly the sample that decided the assertion. */
    fun waitForSample(what: String, ms: Long, sample: () -> Pair<Boolean, String>) {
        val deadline = SystemClock.uptimeMillis() + ms
        var last: String? = null
        do {
            val (ready, observed) = sample()
            if (observed != last) {
                note("$what: $observed")
                last = observed
            }
            if (ready) return
            SystemClock.sleep(50)
        } while (SystemClock.uptimeMillis() < deadline)
        throw AssertionError("$what: $last")
    }

    private val tasks = mutableListOf<Activity>()
    private val reported = mutableSetOf<Throwable>()

    // Closeable.use attaches a cleanup exception to the original failure with addSuppressed.
    fun <T> during(restore: () -> Unit, action: () -> T): T =
        Closeable { observe(restore) }.use { observe(action) }

    fun <T> withTask(type: Class<out Activity>, action: (Activity) -> T): T {
        val activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, type)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK)
                .putExtra(ImeTestActivity.MODE, LayoutParams.SOFT_INPUT_ADJUST_RESIZE or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN),
        )
        tasks += activity
        return during(restore = {
            main { if (!activity.isDestroyed) activity.finishAndRemoveTask() }
            waitFor("RESTORE: close test activity") {
                val destroyed = activity.isDestroyed
                destroyed to "${activity.javaClass.simpleName} destroyed=$destroyed"
            }
            tasks.remove(activity)
        }) { action(activity) }
    }

    fun resumed(activity: Activity) =
        ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(activity) == Stage.RESUMED

    // Capture the failing setup while its windows still exist, before any cleanup changes focus.
    fun <T> observe(action: () -> T): T = try {
        action()
    } catch (failure: Throwable) {
        if (reported.add(failure)) {
            note("failure: $failure")
            runCatching {
                main {
                    for (task in tasks) {
                        val decor = task.window.decorView
                        val stage = ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(task)
                        val mode = Regex("mWindowingMode=[^ }]+").find(task.resources.configuration.toString())?.value
                        note("${task.javaClass.simpleName} task=${task.taskId} state=$stage split=${task.isInMultiWindowMode} " +
                            "mode=$mode focus=${decor.hasWindowFocus()} rotation=${decor.display?.rotation} " +
                            "orientation=${task.requestedOrientation} insets=${decor.rootWindowInsets}")
                        describe(decor, 0)
                    }
                }
                val target = shell("dumpsys window windows").lineSequence()
                    .firstOrNull { "mInputMethodTarget=" in it }
                note("imeTarget=${target?.trim()} shown=${"mInputShown=true" in shell("dumpsys input_method")}")
                shell("dumpsys activity activities").lineSequence()
                    .filter { "Stack #" in it && "mode=" in it }.forEach { note(it.trim()) }
            }.onFailure { failure.addSuppressed(it) }
        }
        throw failure
    }

    private fun describe(view: View, depth: Int) {
        note("${"  ".repeat(depth)}${view.javaClass.simpleName} ${view.frameOnScreen()} " +
            "size=${view.width}x${view.height} attached=${view.isAttachedToWindow} laidOut=${view.isLaidOut} " +
            "pending=${view.isLayoutRequested} visible=${view.isShown} focused=${view.isFocused}")
        if (view is ViewGroup) for (i in 0 until view.childCount) describe(view.getChildAt(i), depth + 1)
    }

    fun requirePortrait(activity: Activity) {
        val decor = activity.window.decorView
        waitFor("SETUP: need a full portrait window with focus") {
            val frame = decor.frameOnScreen()
            val split = activity.isInMultiWindowMode
            val focus = decor.hasWindowFocus()
            (!split && focus && frame.height() > frame.width() && frame.width() > 0) to
                "frame=$frame split=$split focus=$focus"
        }
    }

    fun note(message: String) { Log.i("Android9Windows", message) }
}

internal fun View.frameOnScreen(): Rect {
    val at = IntArray(2)
    getLocationOnScreen(at)
    return Rect(at[0], at[1], at[0] + width, at[1] + height)
}
