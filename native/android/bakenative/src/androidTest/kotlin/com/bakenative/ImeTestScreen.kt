package com.bakenative

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager.LayoutParams
import android.view.accessibility.AccessibilityWindowInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** Stays the same object when the screen turns or is split. */
open class ImeTestActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        intent.getIntExtra(MODE, -1).takeIf { it >= 0 }?.let(window::setSoftInputMode)
    }

    companion object {
        const val MODE = "mode"
    }
}

/** The same without an action bar, from its theme in the manifest. */
class ImeTestPlainActivity : ImeTestActivity()

/** Android's "Viewing full screen" has the focus while it is there, so no keyboard comes up on the page behind it. */
internal fun withoutTheFullScreenMessage(test: () -> Unit) {
    val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
    fun shell(command: String) =
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command)).bufferedReader().use { it.readText().trim() }
    val message = "immersive_mode_confirmations"
    val before = shell("settings get secure $message")
    shell("settings put secure $message confirmed")
    try {
        test()
    } finally {
        shell(if (before == "null" || before.isEmpty()) "settings delete secure $message" else "settings put secure $message $before")
    }
}

/** Runs every case, also after one has failed, and fails at the end with all that did. */
internal fun <T> everyCase(cases: List<T>, test: (T) -> Unit) {
    val failures = cases.mapNotNull { case -> runCatching { test(case) }.exceptionOrNull()?.let { case to it } }
    if (failures.isEmpty()) return
    val all = AssertionError(failures.joinToString("\n") { (case, failure) -> "$case: $failure" })
    failures.forEach { (_, failure) -> all.addSuppressed(failure) }
    throw all
}

/**
 * A page on a real device for the keyboard tests: a text field of the host above a root with a text field of its own.
 * It needs neither the JNI libraries nor a bundle. [events] is what the page would be told.
 *
 * The window has its mode before the system adds it, as with a mode in the manifest. Android 9 forgets a mode that comes
 * [late] when a view appears or goes, and takes adjustPan. So each reading with the keyboard checks [systemMode].
 */
internal class ImeTestScreen(
    private var softInputMode: Int,
    private val activityClass: Class<out Activity> = ImeTestActivity::class.java,
    private val late: Boolean = false,
) {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val events = mutableListOf<Pair<String, Int>>()

    /** [events] in one list with the insets that Android sent the page's window ("inset"), each with its time. */
    val times = mutableListOf<Triple<String, Int, Long>>()
    lateinit var activity: Activity
    lateinit var root: BakeNativeRootView

    /** Between the window and the root. It takes [used] px of the bottom inset. */
    lateinit var parent: FrameLayout
    var used = 0
    lateinit var hostField: EditText
    lateinit var field: BakeTextInput
    val decor: View get() = activity.window.decorView

    init {
        shell("settings put secure show_ime_with_hard_keyboard 1")
        Log.i(TAG, START)
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, activityClass).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra(ImeTestActivity.MODE, if (late) -1 else softInputMode or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN),
        )
        main {
            if (late) activity.window.setSoftInputMode(softInputMode or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
            root = try {
                BakeNativeRootView.skipNativeInitForTest = true
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            root.imeState.keyboardEventForTest = { state, overlap ->
                events += state to overlap
                times += Triple(state, overlap, SystemClock.uptimeMillis())
            }
            hostField = EditText(activity)
            val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
            column.addView(hostField, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            column.addView(root, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
            parent = object : FrameLayout(activity) {
                @Suppress("DEPRECATION")
                override fun dispatchApplyWindowInsets(insets: WindowInsets): WindowInsets {
                    times += Triple("inset", insets.systemWindowInsetBottom, SystemClock.uptimeMillis())
                    return super.dispatchApplyWindowInsets(
                        if (used == 0) insets else insets.run {
                            replaceSystemWindowInsets(systemWindowInsetLeft, systemWindowInsetTop, systemWindowInsetRight, maxOf(0, systemWindowInsetBottom - used))
                        },
                    )
                }
            }
            parent.addView(column)
            activity.setContentView(parent)
            field = BakeTextInput(activity)
            root.pageScrollView.addView(field)
            field.applyFrame(0, 0, 400, 120)
        }
        waitFor("the page is laid out and has the focus") { root.isLaidOut && decor.hasWindowFocus() }
    }

    fun rootEnd(): Int {
        val at = IntArray(2)
        root.getLocationOnScreen(at)
        return at[1] + root.height
    }

    /** The page's window goes behind the bars. Not with LAYOUT_STABLE: that one keeps a hidden bar in the system inset. */
    @Suppress("DEPRECATION")
    fun goBehindTheBar(ignores: Boolean = false, hidden: Boolean = false) {
        val behind = View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        val away = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        main {
            root.ignoresSafeArea = ignores
            decor.systemUiVisibility = if (hidden) behind or away else behind
        }
        waitFor("the page ends at the end of the screen, hidden bar=$hidden") {
            rootEnd() == decor.height && (decor.rootWindowInsets.systemWindowInsetBottom == 0) == hidden
        }
    }

    fun main(action: () -> Unit) = instrumentation.runOnMainSync(action)

    fun <T> read(value: () -> T): T {
        var result: T? = null
        main { result = value() }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    fun waitFor(what: String, ms: Long = 8000, condition: () -> Boolean) = assertTrue(what, comes(ms, condition))

    fun comes(ms: Long, condition: () -> Boolean): Boolean {
        val end = SystemClock.uptimeMillis() + ms
        while (!read(condition)) {
            if (SystemClock.uptimeMillis() > end) return false
            SystemClock.sleep(50)
        }
        return true
    }

    fun shell(command: String): String =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .bufferedReader().use { it.readText() }

    /**
     * The attributes that the system has for this window. A dialog on it has the same name in the list of windows, but only
     * the activity's own window is a BASE_APPLICATION.
     */
    fun systemAttributes(): String {
        // Not the line of its WindowStateAnimator, which ends the same way.
        val entry = Regex(" Window\\{(\\S+) [^}]*${activityClass.simpleName}\\}:")
        val end = SystemClock.uptimeMillis() + 5000
        var own: Map<String, String>
        // The window of the test before can still be in the list for a moment.
        do {
            val dump = shell("dumpsys window windows")
            own = entry.findAll(dump).associate { it.groupValues[1] to dump.substring(it.range.last + 1).substringAfter("mAttrs=", "").substringBefore("Requested w=") }
                .filterValues { "ty=BASE_APPLICATION" in it }
        } while (own.size != 1 && SystemClock.uptimeMillis() < end)
        assertEquals("windows of the test in the system's list", 1, own.size)
        return own.values.single().replace(Regex("\\s+"), " ")
    }

    /** Each window that the system has for this app, by what it is. A window of a kind that nobody expects comes with its name and type. */
    fun windows(): List<String> {
        val dump = shell("dumpsys window windows")
        // Not the lines of the WindowStateAnimators, which end the same way.
        return Regex(" Window\\{(\\S+) \\S+ ([^}]*)\\}:").findAll(dump).associate { entry ->
            val (id, title) = entry.destructured
            val text = dump.substring(entry.range.last + 1).substringBefore("Requested w=")
            val type = Regex("ty=(\\w+)").find(text)?.groupValues?.get(1)
            val isOfActivity = title.endsWith(activityClass.simpleName)
            id to when {
                "package=${instrumentation.targetContext.packageName} " !in text -> null
                isOfActivity && type == "BASE_APPLICATION" -> ACTIVITY
                // It gets the name of the activity, and so does a sheet. Which of the two it is, the step of the test says.
                isOfActivity && type == "APPLICATION" -> OUR_DIALOG
                title == HOST_DIALOG && type == "APPLICATION" -> HOST_DIALOG
                title == BakeImeWindow.TITLE && type == "APPLICATION_PANEL" -> EXTRA
                else -> "$title of type $type"
            }
        }.values.filterNotNull().sorted()
    }

    /** Exactly these windows and no other. The system takes a moment to add or to remove one. */
    fun hasWindows(state: String, vararg expected: String?) {
        val right = expected.filterNotNull().sorted()
        val end = SystemClock.uptimeMillis() + 5000
        var now = windows()
        while (now != right && SystemClock.uptimeMillis() < end) {
            Log.i(TAG, "windows, $state, not yet: $now")
            SystemClock.sleep(100)
            now = windows()
        }
        Log.i(TAG, "windows, $state: $now")
        assertEquals("$state: windows", right, now)
    }

    /** The same with one look and no wait: a window that goes late is a fault too. */
    fun hasWindowsNow(state: String, vararg expected: String?) {
        val now = windows()
        Log.i(TAG, "windows, $state: $now")
        assertEquals("$state: windows", expected.filterNotNull().sorted(), now)
    }

    /** The extra window, where one belongs: below Android 11, with adjustNothing, while a field of ours on the page has the focus. */
    val extraOfPage get() = EXTRA.takeIf { Build.VERSION.SDK_INT < 30 && softInputMode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING }

    /** What the window does now, whatever its own attributes say. */
    fun systemMode(): String = checkNotNull(Regex("adjust=(\\w+)").find(systemAttributes())) { "no mode in the system's list" }.groupValues[1]

    /** The host sets another mode while the window is there. */
    fun changeMode(to: Int) {
        softInputMode = to
        main { activity.window.setSoftInputMode(to or LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN) }
        SystemClock.sleep(1000)
        checkMode()
    }

    private fun checkMode() {
        if (!late) assertEquals("the mode in the system's list", MODES.getValue(softInputMode), systemMode())
    }

    /** What the system says, not what this library believes. */
    fun keyboardIsShown() = "mInputShown=true" in shell("dumpsys input_method")

    fun waitForKeyboard(shown: Boolean) {
        val end = SystemClock.uptimeMillis() + 8000
        while (keyboardIsShown() != shown) {
            assertTrue("the system's keyboard, shown=$shown", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(100)
        }
        // Its window moves in or out, and the page may be told a moment later.
        SystemClock.sleep(1000)
        checkMode()
    }

    /** Until the page is told nothing new for half a second. A movement that never ends fails. */
    fun waitUntilQuiet() {
        val end = SystemClock.uptimeMillis() + 5000
        var before = -1
        var now = read { events.size }
        while (now != before) {
            assertTrue("the keyboard still moves: ${read { events.toList() }}", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(500)
            before = now
            now = read { events.size }
        }
    }

    /**
     * How many movements belong to the heights that Android sent since [times] was cleared: one starts with a new height that
     * comes while none is running. Only adjustResize has the keyboard in these insets.
     */
    fun movementsOfAndroid(): Int = read {
        var count = 0
        var isMoving = false
        var last = 0
        for ((what, px, _) in times) when (what) {
            "inset" -> if (px != last) {
                last = px
                if (!isMoving) count++
                isMoving = true
            }
            "didShow" -> isMoving = false
        }
        count
    }

    fun openKeyboard(target: View) {
        main {
            assertTrue("the field takes the focus", target.requestFocus())
            activity.getSystemService(InputMethodManager::class.java).showSoftInput(target, 0)
        }
        waitForKeyboard(true)
    }

    /** A text field of ours in a dialog of the root: one that fills the screen, or a sheet that floats at its bottom. */
    fun openInDialog(sheet: Boolean): BakeTextInput {
        lateinit var target: BakeTextInput
        main {
            val panel = BakeModalView(activity)
            target = BakeTextInput(activity)
            panel.addView(target)
            panel.applyFrame(0, 0, root.width, if (sheet) 500 else decor.height)
            target.applyFrame(0, 0, 400, 120)
            if (sheet) root.presentOrUpdateSheetDialog(panel) else root.presentOrUpdateModalDialog(panel, 0)
        }
        waitFor("the dialog has the focus") { target.hasWindowFocus() && target.width > 0 }
        return target
    }

    /** Where the keyboard starts on the screen, from the list of windows that accessibility services get. */
    fun keyboardTop(): Int {
        val automation = instrumentation.uiAutomation
        automation.serviceInfo = automation.serviceInfo.apply { flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS }
        val end = SystemClock.uptimeMillis() + 5000
        val bounds = Rect()
        while (SystemClock.uptimeMillis() < end) {
            val keyboard = automation.windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
            if (keyboard != null) {
                keyboard.getBoundsInScreen(bounds)
                if (bounds.top > 0) return bounds.top
            }
            SystemClock.sleep(100)
        }
        throw AssertionError("the system lists no keyboard window with a position: $bounds")
    }

    fun back() {
        shell("input keyevent 4")
        SystemClock.sleep(1500)
    }

    fun isOpen() = root.handleKeyboardModuleCallTyped("isVisible") as Boolean

    fun height() = (root.handleKeyboardModuleCallTyped("getHeight") as Number).toInt()

    fun leakWarnings() = shell("logcat -d -v raw").substringAfterLast(START).lines().filter { "has leaked window" in it }

    fun close() {
        main { activity.finish() }
        waitFor("the activity is destroyed") { activity.isDestroyed }
    }

    companion object {
        const val TAG = "ImeDevice"
        const val ACTIVITY = "activity"
        const val OUR_DIALOG = "sheet or modal"
        const val HOST_DIALOG = "ImeTestHostDialog"
        const val EXTRA = "extra window"
        val MODES = mapOf(
            LayoutParams.SOFT_INPUT_ADJUST_NOTHING to "nothing", LayoutParams.SOFT_INPUT_ADJUST_PAN to "pan", LayoutParams.SOFT_INPUT_ADJUST_RESIZE to "resize",
        )
        private const val START = "ImeTestScreen starts"
    }
}
