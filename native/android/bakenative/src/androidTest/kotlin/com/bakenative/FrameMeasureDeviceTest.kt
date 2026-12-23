package com.bakenative

import android.app.UiAutomation
import android.accessibilityservice.AccessibilityService
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Test

/** Measures only, never for a PR: what Android tells a plain page and two kinds of extra window on it. Nothing of the library is on the page. */
@Suppress("DEPRECATION")
class FrameMeasureDeviceTest {
    private fun say(text: String) { Log.i("BakeFrames", text) }

    private class Plain(val screen: ImeTestScreen, val field: EditText) { val windows = LinkedHashMap<String, View>() }

    private fun plain(mode: Int = LayoutParams.SOFT_INPUT_ADJUST_NOTHING): Plain {
        val screen = ImeTestScreen(mode)
        val field = screen.read {
            EditText(screen.activity).also {
                it.imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
                screen.activity.setContentView(FrameLayout(screen.activity).apply { addView(it) })
            }
        }
        SystemClock.sleep(500)
        return Plain(screen, field)
    }

    private fun Plain.add(name: String, flags: Int) = screen.main {
        val params = LayoutParams(
            1, ViewGroup.LayoutParams.MATCH_PARENT, LayoutParams.TYPE_APPLICATION_PANEL,
            LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCHABLE or LayoutParams.FLAG_LAYOUT_IN_SCREEN or flags,
            PixelFormat.TRANSPARENT,
        )
        params.gravity = Gravity.LEFT or Gravity.TOP
        params.softInputMode = LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        params.token = screen.decor.windowToken
        params.title = "Measure $name"
        val view = View(screen.activity)
        screen.activity.windowManager.addView(view, params)
        view.viewTreeObserver.addOnGlobalLayoutListener { say("  layout $name ${numbers(view)}") }
        windows[name] = view
    }

    private fun numbers(view: View): String {
        val at = IntArray(2).also(view::getLocationOnScreen)
        val seen = Rect().also(view::getWindowVisibleDisplayFrame)
        val insets = view.rootWindowInsets?.run {
            "system=$systemWindowInsetLeft,$systemWindowInsetTop,$systemWindowInsetRight,$systemWindowInsetBottom " +
                "stable=$stableInsetLeft,$stableInsetTop,$stableInsetRight,$stableInsetBottom"
        }
        return "at=${at[0]},${at[1]} size=${view.width}x${view.height} end=${at[1] + view.height} visible=$seen $insets"
    }

    private fun Plain.show(state: String) {
        SystemClock.sleep(1200)
        val shown = screen.keyboardIsShown()
        screen.main {
            say("$state keyboard=$shown page ${numbers(screen.decor)}")
            for ((name, view) in windows) say("$state keyboard=$shown $name ${numbers(view)}")
        }
    }

    private fun Plain.keyboard(open: Boolean) {
        screen.main {
            val input = screen.activity.getSystemService(InputMethodManager::class.java)
            if (open) { field.requestFocus(); input.showSoftInput(field, 0) } else input.hideSoftInputFromWindow(field.windowToken, 0)
        }
        val end = SystemClock.uptimeMillis() + 5000
        while (screen.keyboardIsShown() != open && SystemClock.uptimeMillis() < end) SystemClock.sleep(100)
        if (screen.keyboardIsShown() != open) say("the keyboard did not become open=$open")
    }

    private fun Plain.closedOpenClosed(state: String) {
        show("$state closed")
        keyboard(true)
        show("$state open")
        keyboard(false)
        show("$state closed again")
    }

    private fun step(name: String, action: () -> Unit) = try { action() } catch (e: Throwable) { say("$name stopped: $e") }

    @Test
    fun measure() {
        val plain = plain()
        val screen = plain.screen
        val automation = screen.instrumentation.uiAutomation
        try {
            plain.add("asNow", 0)
            plain.add("insetDecor", LayoutParams.FLAG_LAYOUT_INSET_DECOR)
            step("portrait") { plain.closedOpenClosed("portrait") }
            step("bars hidden") {
                screen.main {
                    screen.decor.systemUiVisibility = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                }
                plain.closedOpenClosed("bars hidden")
                screen.main { screen.decor.systemUiVisibility = 0 }
            }
            step("split") {
                automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN)
                SystemClock.sleep(2000)
                say("split is on: ${screen.read { screen.activity.isInMultiWindowMode }}")
                plain.closedOpenClosed("split")
                automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN)
                SystemClock.sleep(2000)
            }
        } finally {
            screen.main { plain.windows.values.forEach { screen.activity.windowManager.removeViewImmediate(it) } }
            screen.close()
        }
    }

    /** The screen turns under an open page, then the page is asked in landscape, where the bar is at the side. */
    @Test
    fun measureLandscape() {
        val plain = plain()
        val automation = plain.screen.instrumentation.uiAutomation
        try {
            plain.add("asNow", 0)
            plain.add("insetDecor", LayoutParams.FLAG_LAYOUT_INSET_DECOR)
            automation.setRotation(UiAutomation.ROTATION_FREEZE_90)
            step("landscape") { plain.closedOpenClosed("landscape") }
        } finally {
            automation.setRotation(UiAutomation.ROTATION_FREEZE_0)
            SystemClock.sleep(1000)
            automation.setRotation(UiAutomation.ROTATION_UNFREEZE)
            step("end") {
                plain.screen.main { plain.windows.values.forEach { plain.screen.activity.windowManager.removeViewImmediate(it) } }
                plain.screen.close()
            }
        }
    }

    /** A page with adjustPan: every layout of its own window next to those of the extra windows, also while the screen turns. */
    @Test
    fun measurePan() {
        val plain = plain(LayoutParams.SOFT_INPUT_ADJUST_PAN)
        val screen = plain.screen
        val automation = screen.instrumentation.uiAutomation
        try {
            plain.add("asNow", 0)
            plain.add("insetDecor", LayoutParams.FLAG_LAYOUT_INSET_DECOR)
            screen.main { screen.decor.viewTreeObserver.addOnGlobalLayoutListener { say("  layout page ${numbers(screen.decor)}") } }
            step("pan") { plain.closedOpenClosed("pan") }
            step("pan turn") {
                automation.setRotation(UiAutomation.ROTATION_FREEZE_90)
                plain.show("pan turned")
                automation.setRotation(UiAutomation.ROTATION_FREEZE_0)
                plain.show("pan turned back")
            }
        } finally {
            automation.setRotation(UiAutomation.ROTATION_FREEZE_0)
            automation.setRotation(UiAutomation.ROTATION_UNFREEZE)
            step("end") {
                screen.main { plain.windows.values.forEach { screen.activity.windowManager.removeViewImmediate(it) } }
                screen.close()
            }
        }
    }

    /** Does the system's keyboard come up on a plain page without bars? */
    @Test
    fun plainImmersive() {
        val plain = plain()
        try {
            plain.screen.main {
                plain.screen.decor.systemUiVisibility = View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            }
            SystemClock.sleep(1000)
            plain.show("plain immersive before")
            plain.keyboard(true)
            plain.show("plain immersive asked")
            say("window focus=${plain.screen.read { plain.screen.decor.hasWindowFocus() }}, input: " +
                plain.screen.shell("dumpsys window windows").lines().filter { "mCurrentFocus" in it || "ImmersiveModeConfirmation" in it }.joinToString { it.trim() })
        } finally {
            plain.screen.close()
        }
    }
}
