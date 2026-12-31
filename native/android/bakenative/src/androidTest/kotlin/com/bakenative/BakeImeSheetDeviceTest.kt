package com.bakenative

import android.app.Dialog
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A floating sheet over the page, with the real keyboard. The system moves the sheet above the keyboard and tells its
 * window nothing below Android 11. So a field in it reports nothing there, but a keyboard that was open for the page
 * stays open for it until it really closes. Newer versions are checked with their insets.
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

    /**
     * From Android 11 on: what the page was told last is what the keyboard is, and it heard these ends and no other, so nothing
     * jumps in between. In 1 of 39 openings, also before #1043, the end of the page's own keyboard came only with the next
     * opening. So those two steps are read together.
     */
    private fun heard(name: String, ends: List<String>, vararg steps: Told) {
        val last = steps.last()
        assertEquals("$name, open: $last", last.shown, last.open)
        assertEquals("$name, ends: ${steps.toList()}", ends, steps.flatMap { it.events }.filter { it.startsWith("did") })
    }

    /**
     * The same steps with a plain Android page and a plain dialog, and nothing of this library: is the keyboard still there
     * when the dialog has the focus, before its field has? InputMethodManagerService of Android 9 and 10 hides it for a
     * window that names no state for it and has no text editor in focus.
     */
    private fun plainKeyboardStays(mode: Int): Boolean {
        val screen = ImeTestScreen(mode)
        try {
            val page = EditText(screen.activity)
            screen.main { screen.activity.setContentView(FrameLayout(screen.activity).apply { addView(page) }) }
            screen.hasWindows("a plain page, nothing of ours is left", ImeTestScreen.ACTIVITY)
            screen.openKeyboard(page)
            val field = EditText(screen.activity)
            val dialog = screen.read {
                Dialog(screen.activity).apply {
                    requestWindowFeature(Window.FEATURE_NO_TITLE)
                    // As in the sheet of ours, the field does not take the focus by itself.
                    val content = FrameLayout(screen.activity).apply {
                        isFocusableInTouchMode = true
                        addView(field, FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, 500))
                    }
                    setContentView(content)
                    window!!.run {
                        attributes = attributes.apply { title = ImeTestScreen.HOST_DIALOG }
                        setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
                        setGravity(Gravity.BOTTOM)
                        setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                    }
                    show()
                }
            }
            screen.waitFor("the plain dialog has the focus") { field.hasWindowFocus() && field.width > 0 }
            SystemClock.sleep(1500)
            val stays = screen.keyboardIsShown()
            val hasFocus = screen.read { field.hasFocus() }
            screen.openKeyboard(field)
            Log.i(ImeTestScreen.TAG, "api=$api plain page mode=$mode: keyboard=$stays when the dialog is there, its field has the focus=$hasFocus, then shown again")
            assertEquals("the field has no focus yet", false, hasFocus)
            screen.hasWindows("a plain page with a plain dialog", ImeTestScreen.ACTIVITY, ImeTestScreen.HOST_DIALOG)
            screen.main { dialog.dismiss() }
            return stays
        } finally {
            screen.close()
        }
    }

    private fun takeover(close: String, action: (ImeTestScreen, BakeTextInput) -> Unit) {
        everyCase(modes) { mode ->
            val name = "takeover mode=$mode $close"
            val plainStays = plainKeyboardStays(mode)
            val screen = ImeTestScreen(mode)
            try {
                screen.openKeyboard(screen.field)
                val page = screen.told("$name, page field")
                assertTrue("$name: $page", page.shown && page.open)
                screen.hasWindows("$name, page field", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                val field = screen.openInDialog(sheet = true)
                val opened = screen.told("$name, sheet is there")
                if (api < 30) {
                    assertEquals("$name: as on a plain page: $opened", plainStays, opened.shown)
                    assertEquals("$name: $opened", opened.shown, opened.open)
                    assertEquals("$name: $opened", if (opened.shown) emptyList() else listOf("willHide", "didHide"), opened.events)
                }
                screen.openKeyboard(field)
                val sheet = screen.told("$name, sheet field")
                // The keyboard was open for the page when the sheet came, and the page's field keeps the focus of its own window. So
                // the page is told until the sheet has gone, and its extra window stays for that.
                assertTrue("$name: the page's field has the focus of its window", screen.read { screen.field.isFocused })
                screen.hasWindows("$name, sheet field", ImeTestScreen.ACTIVITY, ImeTestScreen.OUR_DIALOG, screen.extraOfPage)
                if (api < 30) {
                    assertTrue("$name: closed while the keyboard is open: $sheet", sheet.shown && sheet.open)
                    assertEquals("$name: the page's height stays", page.height, sheet.height)
                    assertEquals("$name: $sheet", if (opened.shown) emptyList() else listOf("willShow", "didShow"), sheet.events)
                } else {
                    assertEquals("$name: $opened", opened.shown, opened.open)
                    heard("$name, sheet field", if (opened.shown) emptyList() else listOf("didHide", "didShow"), opened, sheet)
                }
                action(screen, field)
                val after = screen.told("$name, afterwards")
                if (close == "dismiss") screen.hasWindows("$name, afterwards", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                else screen.hasWindows("$name, afterwards", ImeTestScreen.ACTIVITY, ImeTestScreen.OUR_DIALOG, screen.extraOfPage)
                if (api >= 30) return@everyCase heard("$name, afterwards", listOf("didHide"), after)
                assertEquals("$name: $after", after.shown, after.open)
                if (after.shown) {
                    // The page's field has the focus again and can keep the keyboard.
                    screen.back()
                    screen.told("$name, then Back").closedOnce(name)
                } else {
                    after.closedOnce(name)
                }
                // The keyboard has gone and the extra window is still there, until the page's field loses the focus.
                if (close != "dismiss") screen.main { screen.root.dismissSheetDialog(notifyJs = false) }
                screen.hasWindows("$name, sheet has gone", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                screen.main { screen.hostField.requestFocus() }
                screen.hasWindows("$name, the page's field has lost the focus", ImeTestScreen.ACTIVITY)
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
        everyCase(modes.flatMap { listOf(it to true, it to false) }) { (mode, focused) ->
            val name = "sheet first mode=$mode, the page's field has the focus=$focused"
            val screen = ImeTestScreen(mode)
            try {
                if (focused) screen.main { assertTrue(screen.field.requestFocus()) }
                assertFalse("$name: no keyboard when the sheet comes", screen.keyboardIsShown())
                val extraOfFocus = screen.extraOfPage.takeIf { focused }
                screen.hasWindows("$name, before", ImeTestScreen.ACTIVITY, extraOfFocus)
                screen.openKeyboard(screen.openInDialog(sheet = true))
                val sheet = screen.told("$name, sheet field")
                screen.hasWindows("$name, sheet field", ImeTestScreen.ACTIVITY, ImeTestScreen.OUR_DIALOG)
                if (api < 30) assertEquals("$name: $sheet", false to emptyList<String>(), sheet.open to sheet.events)
                else heard("$name, sheet field", listOf("didShow"), sheet)
                screen.main { screen.root.dismissSheetDialog(notifyJs = false) }
                val dismissed = screen.told("$name, dismissed")
                screen.hasWindows("$name, dismissed", ImeTestScreen.ACTIVITY, extraOfFocus)
                if (api < 30) {
                    assertEquals("$name: $dismissed", dismissed.shown, dismissed.open)
                    assertTrue("$name: $dismissed", dismissed.events.count { it == "didHide" } <= 1)
                } else {
                    heard("$name, dismissed", listOf("didHide"), dismissed)
                }
                screen.openKeyboard(screen.field)
                val page = screen.told("$name, page field")
                screen.hasWindows("$name, page field", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                if (api < 30) assertTrue("$name: $page", page.shown && page.open)
                else heard("$name, page field", listOf("didShow"), page)
                screen.back()
                val closed = screen.told("$name, closed")
                closed.closedOnce(name)
            } finally {
                screen.close()
            }
        }
    }
}
