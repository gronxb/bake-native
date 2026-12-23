package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Rect
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.concurrent.thread

/** Only a log: a page with a hidden bar and the first opening of the keyboard, with the time of each message. No statement is checked. */
@Suppress("DEPRECATION")
class BakeImeHiddenBarLog {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun shell(command: String) = ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
        .bufferedReader().use { it.readText() }

    @Test
    fun theFirstOpening() {
        val message = "immersive_mode_confirmations"
        val before = shell("settings get secure $message").trim()
        shell("settings put secure $message confirmed")
        shell("settings put secure show_ime_with_hard_keyboard 1")
        try {
            for ((index, mode) in listOf(16, 48, 32, 16, 16).withIndex()) one(index, mode)
        } finally {
            shell(if (before == "null" || before.isEmpty()) "settings delete secure $message" else "settings put secure $message $before")
        }
    }

    private fun one(index: Int, mode: Int) {
        val start = SystemClock.uptimeMillis()
        val changed = java.util.concurrent.atomic.AtomicLong(start)
        fun log(what: String) = Log.i("ImeDiag", "case $index mode=$mode +${SystemClock.uptimeMillis() - start} $what")
        fun main(action: () -> Unit) = instrumentation.runOnMainSync(action)
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("mode", mode or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN),
        )
        lateinit var root: BakeNativeRootView
        lateinit var field: BakeTextInput
        val decor = activity.window.decorView
        val at = IntArray(2)
        val frame = Rect()
        fun ends(of: View): String {
            of.getLocationOnScreen(at)
            frame.setEmpty()
            of.getWindowVisibleDisplayFrame(frame)
            val insets = of.rootWindowInsets
            return "${at[1]}..${at[1] + of.height} system=${insets?.systemWindowInsetTop}/${insets?.systemWindowInsetBottom} " +
                "stable=${insets?.stableInsetTop}/${insets?.stableInsetBottom} visible=${frame.top}..${frame.bottom}"
        }
        var last = ""
        fun look(by: String) {
            val now = "page ${ends(decor)}, extra ${extraWindowOf(decor)?.let(::ends)}, open=${root.handleKeyboardModuleCallTyped("isVisible")} " +
                "height=${root.handleKeyboardModuleCallTyped("getHeight")} inset=${root.imeBottomInsetPx} overlap=${root.computeImeOverlapPx()} focus=${decor.hasWindowFocus()}"
            if (now == last) return
            last = now
            log("$by: $now")
        }
        var running = true
        main {
            root = try {
                BakeNativeRootView.skipNativeInitForTest = true
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            root.onKeyboardEventForLog { state, overlap ->
                changed.set(SystemClock.uptimeMillis())
                log("EVENT $state $overlap")
            }
            val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
            column.addView(EditText(activity), LinearLayout.LayoutParams(MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            column.addView(root, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
            val parent = object : FrameLayout(activity) {
                override fun dispatchApplyWindowInsets(insets: WindowInsets): WindowInsets {
                    log("insets come: system=${insets.systemWindowInsetTop}/${insets.systemWindowInsetBottom} stable=${insets.stableInsetTop}/${insets.stableInsetBottom}")
                    return super.dispatchApplyWindowInsets(insets)
                }
            }
            parent.addView(column)
            activity.setContentView(parent)
            field = BakeTextInput(activity)
            root.pageScrollView.addView(field)
            field.applyFrame(0, 0, 400, 120)
            root.ignoresSafeArea = true
            decor.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            decor.setOnSystemUiVisibilityChangeListener { log("bars: visibility=$it") }
            decor.viewTreeObserver.addOnGlobalLayoutListener { look("layout") }
            Choreographer.getInstance().postFrameCallback(object : Choreographer.FrameCallback {
                override fun doFrame(time: Long) {
                    if (!running) return
                    look("frame")
                    Choreographer.getInstance().postFrameCallback(this)
                }
            })
        }
        // The keyboard's own window, as the system has it. A process of its own each time, so some states can be missed.
        val watcher = thread {
            var seen = ""
            val part = Regex("(mFrame|mGivenContentInsets|mGivenVisibleInsets|containing|parent|display|content|visible|stable)=(\\[\\S+)")
            while (running) {
                val now = part.findAll(shell("dumpsys window InputMethod")).joinToString(" ") { it.value }
                if (now != seen) log("SYSTEM keyboard's window: $now")
                seen = now
            }
        }
        val end = SystemClock.uptimeMillis() + 8000
        var ready = false
        while (!ready && SystemClock.uptimeMillis() < end) {
            SystemClock.sleep(50)
            main { ready = decor.hasWindowFocus() && root.isLaidOut && decor.rootWindowInsets.systemWindowInsetBottom == 0 }
        }
        log("ready=$ready, now the keyboard is asked for")
        changed.set(SystemClock.uptimeMillis())
        main {
            field.requestFocus()
            activity.getSystemService(InputMethodManager::class.java).showSoftInput(field, 0)
        }
        // At least 3 s, and until 2 s after the last event; 10 s at most.
        val asked = SystemClock.uptimeMillis()
        while (SystemClock.uptimeMillis() - asked < 10000 && (SystemClock.uptimeMillis() - asked < 3000 || SystemClock.uptimeMillis() - changed.get() < 2000)) SystemClock.sleep(50)
        log("end, keyboard shown=${"mInputShown=true" in shell("dumpsys input_method")}")
        running = false
        watcher.join()
        shell("input keyevent 4")
        SystemClock.sleep(1000)
        main { activity.finish() }
        SystemClock.sleep(1000)
        assertTrue(true)
    }
}
