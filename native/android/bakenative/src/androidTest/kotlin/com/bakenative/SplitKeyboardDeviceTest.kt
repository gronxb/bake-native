package com.bakenative

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.graphics.Rect
import android.view.View
import android.view.WindowManager.LayoutParams
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A real IME in the lower half of a split display, where window and screen coordinates differ. */
class SplitKeyboardDeviceTest {
    private data class Frames(val window: Rect, val root: Rect)

    private fun frames(screen: ImeTestScreen): Frames = screen.read {
        Frames(screen.decor.frameOnScreen(), screen.root.frameOnScreen())
    }

    private fun checkKeyboard(w: Android9Windows, upper: Activity, screen: ImeTestScreen) {
        screen.lookBeforeEachFrame()
        screen.main {
            screen.hostField.visibility = View.GONE
            // Leave a gap on every edge, including between the card and the navigation bar.
            screen.parent.setPadding(32, 24, 32, 24)
        }
        var last = ""
        screen.waitFor("SETUP: field in an offset root in the lower window") {
            val above = upper.window.decorView.frameOnScreen()
            val window = screen.decor.frameOnScreen()
            val card = screen.root.frameOnScreen()
            val field = screen.field.frameOnScreen()
            val resumed = w.resumed(screen.activity)
            val laidOut = screen.root.isLaidOut && !screen.root.isLayoutRequested && screen.field.isLaidOut
            val state = "upper=$above split=${upper.isInMultiWindowMode} lower=$window split=${screen.activity.isInMultiWindowMode} " +
                "resumed=$resumed focus=${screen.decor.hasWindowFocus()} laidOut=$laidOut card=$card field=$field"
            if (last != state) {
                w.note(state)
                last = state
            }
            upper.isInMultiWindowMode && !above.isEmpty && above.top == 0 && above.bottom <= window.top &&
                screen.activity.isInMultiWindowMode && resumed && laidOut && screen.decor.hasWindowFocus() && window.top > 0 &&
                window.contains(card) && card.top > window.top && card.left > window.left &&
                card.right < window.right && card.bottom < window.bottom && !field.isEmpty && card.contains(field)
        }
        screen.waitUntilQuiet()
        val before = frames(screen)
        assertFalse("SETUP: the keyboard starts closed", screen.keyboardIsShown())
        assertEquals("a split is not a keyboard", false to 0, screen.read { screen.isOpen() to screen.height() })
        assertTrue("no show on entering split", screen.read { screen.events.none { it.first.endsWith("Show") } })
        val tap = screen.read { screen.field.frameOnScreen() }
        screen.shell("input tap ${tap.centerX()} ${tap.centerY()}")
        screen.waitForKeyboard(true)
        screen.waitUntilQuiet()
        val top = screen.keyboardTop()
        val open = frames(screen)
        val covered = (open.root.bottom - top).coerceIn(0, open.root.height())
        val resized = open.window.height() < before.window.height()
        val asked = screen.read { (screen.root.handleKeyboardModuleCallTyped("getHeight") as Number).toDouble() }
        val events = screen.read { screen.events.toList() }
        w.note("adjustResize lower window: before=$before open=$open resized=$resized " +
            "rootShrank=${open.root.height() < before.root.height()} IME top=$top overlap=$covered px asked=$asked dp events=$events")
        assertTrue("SETUP: field focused in the lower task", screen.read {
            screen.activity.isInMultiWindowMode && screen.field.isFocused && screen.decor.hasWindowFocus()
        })
        assertTrue("SETUP: keyboard crosses the original card", top in (before.root.top + 1) until before.root.bottom)
        assertTrue("SETUP: the card still has a visible part", open.root.height() > 0 && open.root.top < top)
        assertTrue("split keyboard is visible even when Android resizes the card", screen.read { screen.isOpen() })
        assertEquals("remaining overlap in the lower window", "didShow" to covered, events.lastOrNull())
        assertEquals("getHeight in dp", covered / screen.root.density.toDouble(), asked, 0.01)

        screen.back()
        screen.waitForKeyboard(false)
        screen.waitUntilQuiet()
        assertTrue("Back closed only the keyboard", screen.read { screen.activity.isInMultiWindowMode })
        assertEquals("the lower window and card after Back", before, frames(screen))
        assertEquals("keyboard after Back", false to 0, screen.read { screen.isOpen() to screen.height() })
        assertEquals("keyboard close event", "didHide" to 0, screen.read { screen.events.lastOrNull() })
    }

    @Test
    fun lowerCardReportsThePartTheKeyboardStillCovers() {
        val w = Android9Windows(InstrumentationRegistry.getInstrumentation())
        w.observe { withKeyboard(w) }
    }

    private fun withKeyboard(w: Android9Windows) {
        val ime = w.shell("settings get secure default_input_method")
        check(ime.isNotEmpty() && ime != "null" && !ime.startsWith("com.callstack.agentdevice.imehelper/")) {
            "SETUP: need an on-screen keyboard, found $ime"
        }
        val key = "show_ime_with_hard_keyboard"
        val previous = w.shell("settings get secure $key")
        w.note("before split: $key=$previous")
        check(previous in listOf("0", "1", "null")) { "SETUP: unexpected $key=$previous" }
        w.during(restore = {
            if (previous == "0") w.shell("settings put secure $key 0")
            val restored = w.shell("settings get secure $key")
            w.note("restored: $key=$restored")
            assertEquals("RESTORE: $key", previous, restored)
        }) {
            if (previous == "0") {
                w.shell("settings put secure $key 1")
                assertEquals("SETUP: enable the on-screen keyboard", "1", w.shell("settings get secure $key"))
            }
            exerciseSplit(w, ime)
        }
    }

    private fun exerciseSplit(w: Android9Windows, ime: String) {
        val automation = w.instrumentation.uiAutomation
        fun toggle() = automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN)
        w.withTask(ImeTestActivity::class.java) { upper ->
            w.requirePortrait(upper)
            val decor = upper.window.decorView
            lateinit var initial: Rect
            w.main { initial = decor.frameOnScreen() }
            w.note("before split: $initial, keyboard=$ime")
            w.during(restore = {
                var split = false
                w.main { split = upper.isInMultiWindowMode }
                if (split) assertTrue("RESTORE: exit split", toggle())
                var last = ""
                w.waitFor("RESTORE: upper task did not return to the original window") {
                    val current = decor.frameOnScreen()
                    val state = "upper=$current split=${upper.isInMultiWindowMode} focus=${decor.hasWindowFocus()}"
                    if (last != state) {
                        w.note("restore observed: $state")
                        last = state
                    }
                    !upper.isInMultiWindowMode && decor.hasWindowFocus() && current == initial
                }
                assertFalse("RESTORE: keyboard still open", "mInputShown=true" in w.shell("dumpsys input_method"))
                assertEquals("RESTORE: keyboard changed", ime, w.shell("settings get secure default_input_method"))
                w.note("restored full window $initial, keyboard closed")
            }) {
                assertTrue("SETUP: enter split", toggle())
                w.waitFor("SETUP: upper window docked") {
                    val frame = decor.frameOnScreen()
                    upper.isInMultiWindowMode && !frame.isEmpty && frame.top == initial.top && frame.bottom < initial.bottom
                }
                // Recents can have focus in the lower half. An adjacent launch would then go above it.
                w.withTask(ImeTestPlainActivity::class.java) { lower ->
                    val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_RESIZE, lower.javaClass, startedActivity = lower)
                    checkKeyboard(w, upper, screen)
                }
            }
        }
    }
}
