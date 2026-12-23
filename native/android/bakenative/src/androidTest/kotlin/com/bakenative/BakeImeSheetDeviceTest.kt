package com.bakenative

import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.InputMethodManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A floating sheet over the page, with the real keyboard. The system moves the sheet above the keyboard and tells its
 * window nothing below Android 11. So a field in it reports nothing there, but a keyboard that was open for the page
 * stays open for it until it really closes. Newer versions only log (tag ImeDevice).
 */
class BakeImeSheetDeviceTest {
    private val modes = listOf(
        LayoutParams.SOFT_INPUT_ADJUST_NOTHING, LayoutParams.SOFT_INPUT_ADJUST_PAN, LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
    )
    private val api = Build.VERSION.SDK_INT

    private class Told(val shown: Boolean, val open: Boolean, val height: Int, val events: List<String>) {
        override fun toString() = "keyboard=$shown told: open=$open height=$height events=$events"
    }

    /** Waits until nothing moves, and says what the system shows and what the page was told since the last call. */
    private fun ImeTestScreen.told(name: String): Told {
        SystemClock.sleep(1500)
        val shown = keyboardIsShown()
        val told = read { Told(shown, isOpen(), height(), events.map { it.first }.filter { it != "move" }).also { events.clear() } }
        Log.i(ImeTestScreen.TAG, "api=$api sheet $name: $told")
        return told
    }

    private fun Told.closedOnce(name: String) {
        assertEquals("$name: $this", false to 0, open to height)
        assertEquals("$name: $this", 1 to 0, events.count { it == "didHide" } to events.count { it == "didShow" })
    }

    private fun takeover(close: String, action: (ImeTestScreen, BakeTextInput) -> Unit) {
        for (mode in modes) {
            val name = "takeover mode=$mode $close"
            val screen = ImeTestScreen(mode)
            try {
                screen.openKeyboard(screen.field)
                val page = screen.told("$name, page field")
                assertTrue("$name: $page", page.shown && page.open)
                val field = screen.openInDialog(sheet = true)
                screen.told("$name, sheet is there")
                screen.openKeyboard(field)
                val sheet = screen.told("$name, sheet field")
                if (api < 30) {
                    assertTrue("$name: closed while the keyboard is open: $sheet", sheet.shown && sheet.open)
                    assertEquals("$name: the page's height stays", page.height, sheet.height)
                    // The keyboard may go for a moment. Then the page hears one pair, in this order, and ends on "open".
                    val pair = sheet.events.filter { it.startsWith("did") }
                    assertTrue("$name: $sheet", pair.isEmpty() || pair == listOf("didHide", "didShow"))
                }
                action(screen, field)
                val after = screen.told("$name, afterwards")
                if (api >= 30) continue
                assertEquals("$name: $after", after.shown, after.open)
                if (after.shown) {
                    // The page's field has the focus again and can keep the keyboard.
                    screen.back()
                    screen.told("$name, then Back").closedOnce(name)
                } else {
                    after.closedOnce(name)
                }
            } finally {
                screen.close()
            }
        }
    }

    @Test
    fun theSheetFieldTakesOverAndClosesItsKeyboard() = takeover("hide") { screen, field ->
        screen.main {
            screen.activity.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(field.windowToken, 0)
        }
    }

    @Test
    fun theSheetFieldTakesOverAndBackClosesTheKeyboard() = takeover("Back") { screen, _ -> screen.back() }

    @Test
    fun theSheetFieldTakesOverAndTheSheetIsDismissed() = takeover("dismiss") { screen, _ ->
        screen.main { screen.root.dismissSheetDialog(notifyJs = false) }
    }

    @Test
    fun afterASheetFieldThePageFieldReportsAgain() {
        for (mode in modes) {
            val name = "sheet first mode=$mode"
            val screen = ImeTestScreen(mode)
            try {
                screen.openKeyboard(screen.openInDialog(sheet = true))
                val sheet = screen.told("$name, sheet field")
                if (api < 30) assertEquals("$name: $sheet", false to emptyList<String>(), sheet.open to sheet.events)
                screen.main { screen.root.dismissSheetDialog(notifyJs = false) }
                val dismissed = screen.told("$name, dismissed")
                if (api < 30) {
                    assertEquals("$name: $dismissed", dismissed.shown, dismissed.open)
                    assertTrue("$name: $dismissed", dismissed.events.count { it == "didHide" } <= 1)
                }
                screen.openKeyboard(screen.field)
                val page = screen.told("$name, page field")
                if (api < 30) assertTrue("$name: $page", page.shown && page.open)
                screen.back()
                val closed = screen.told("$name, closed")
                if (api < 30) closed.closedOnce(name)
            } finally {
                screen.close()
            }
        }
    }
}
