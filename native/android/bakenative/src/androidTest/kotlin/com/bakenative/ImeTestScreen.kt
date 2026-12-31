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
import android.view.Choreographer
import android.view.View
import android.view.ViewTreeObserver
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

/** A secure setting of the device that has [value] until [restore]. */
internal class SecureSetting(private val name: String, value: String) {
    private val before = shell("settings get secure $name")

    init {
        shell("settings put secure $name $value")
    }

    fun restore() {
        shell(if (before == "null" || before.isEmpty()) "settings delete secure $name" else "settings put secure $name $before")
    }

    private fun shell(command: String): String {
        val output = InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command)
        return ParcelFileDescriptor.AutoCloseInputStream(output).bufferedReader().use { it.readText().trim() }
    }
}

/** Android's "Viewing full screen" has the focus while it is there, so no keyboard comes up on the page behind it. */
internal fun withoutTheFullScreenMessage(test: () -> Unit) {
    val confirmed = SecureSetting("immersive_mode_confirmations", "confirmed")
    try {
        test()
    } finally {
        confirmed.restore()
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
    // Window tests already launched the activity in the required task and prepared the emulator.
    startedActivity: Activity? = null,
) {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val events = mutableListOf<Pair<String, Int>>()

    /** [events] with their times, in one list with the bottom insets of the page's window ("inset") and what [recordHeights] sees. */
    val times = mutableListOf<ImeTime>()
    lateinit var activity: Activity
    lateinit var root: BakeNativeRootView

    /** Between the window and the root. It takes [used] px of the bottom inset. */
    lateinit var parent: FrameLayout
    var used = 0
    lateinit var hostField: EditText
    lateinit var field: BakeTextInput
    val decor: View get() = activity.window.decorView

    /** The keyboard comes up also where the device has a hardware one, until [close]. */
    private val keyboardSetting = if (startedActivity == null) SecureSetting("show_ime_with_hard_keyboard", "1") else null

    init {
        Log.i(TAG, START)
        activity = startedActivity ?: instrumentation.startActivitySync(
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
                times += ImeTime(state, overlap, SystemClock.uptimeMillis())
            }
            hostField = EditText(activity)
            val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
            column.addView(hostField, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            column.addView(root, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
            parent = object : FrameLayout(activity) {
                @Suppress("DEPRECATION")
                override fun dispatchApplyWindowInsets(insets: WindowInsets): WindowInsets {
                    times += ImeTime("inset", insets.systemWindowInsetBottom, SystemClock.uptimeMillis())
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
        val ready = comes(8000) { root.isLaidOut && decor.hasWindowFocus() }
        // No test has this screen yet, so none closes it.
        if (!ready) keyboardSetting?.restore()
        assertTrue("the page is laid out and has the focus", ready)
    }

    /** The field ends where the root ends, so an open keyboard would cover it. */
    fun placeFieldAtTheEnd() = main {
        field.applyFrame(0, root.height - 120, 400, root.height)
        assertEquals("the height of the field", 120, field.height)
    }

    /** As every root with a page does. This one has no native code, so it does not start that by itself. */
    fun lookBeforeEachFrame() = main { root.viewTreeObserver.addOnPreDrawListener(root.placeWatch) }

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
     * From now on [times] also has what Android says itself: how far the keyboard covers the window, read by this test in each
     * frame and at each layout of the window, and the questions of the library. With adjustNothing only the extra window hears of
     * the keyboard, so that one is read. The change to that window has a line of its own. It is a new height only when the number
     * is another one, because the keyboard can be there before that window is.
     */
    fun recordHeights() = main {
        val frame = Rect()
        val seen = Rect()
        val at = IntArray(2)
        var covered = 0
        var from: View = decor
        val observed = HashSet<View>()
        lateinit var look: () -> Unit
        val onLayout = ViewTreeObserver.OnGlobalLayoutListener { look() }
        look = {
            val window = BakeImeWindow.of(decor)?.view ?: decor
            if (observed.add(window)) window.viewTreeObserver.addOnGlobalLayoutListener(onLayout)
            if (window.isAttachedToWindow && window.isLaidOut) {
                window.getWindowVisibleDisplayFrame(frame)
                window.getLocationOnScreen(at)
                val now = at[1] + window.height - frame.bottom
                val time = SystemClock.uptimeMillis()
                val name = if (window === decor) "page" else "extra"
                val other = window !== from
                if (other) times += ImeTime(ImeTime.WINDOW, now, time, name)
                if (now != covered) times += ImeTime(ImeTime.HEIGHT, now, time, name) else if (frame != seen && !other) times += ImeTime(ImeTime.FRAME, frame.top, time, name)
                from = window
                covered = now
                seen.set(frame)
            }
        }
        val choreographer = Choreographer.getInstance()
        choreographer.postFrameCallback(object : Choreographer.FrameCallback {
            override fun doFrame(time: Long) {
                if (activity.isDestroyed) return
                look()
                choreographer.postFrameCallback(this)
            }
        })
        val below30 = root.imeState.below30
        val ask = below30.layOutAgain
        below30.layOutAgain = {
            times += ImeTime(ImeTime.QUESTION, 0, SystemClock.uptimeMillis())
            ask(it)
        }
        // Only for the log: Android can give a height between two looks of this test that the library saw.
        val real = below30.visibleBottom
        var read = -1
        below30.visibleBottom = VisibleBottom { window ->
            real.of(window).also {
                if (it != read) times += ImeTime(ImeTime.LIBRARY, it, SystemClock.uptimeMillis())
                read = it
            }
        }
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
        try {
            main { activity.finish() }
            waitFor("the activity is destroyed") { activity.isDestroyed }
        } finally {
            keyboardSetting?.restore()
        }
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
