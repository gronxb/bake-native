package com.bakenative

import android.os.SystemClock
import android.view.inputmethod.InputMethodManager
import org.junit.Test

/**
 * Only a log: the windows while a field in a sheet takes over the keyboard that a field of the page opened, and after each way
 * the keyboard or the sheet can go. The steps of BakeImeSheetDeviceTest. No statement is checked.
 */
class BakeImeTakeoverWindowLog {
    @Test
    fun theWindowsOfATakeover() {
        for ((mode, name) in ImeTestScreen.MODES) for (close in listOf("hide", "Back", "dismiss")) {
            val screen = ImeTestScreen(mode)
            val state = "takeover, $name, $close"
            var asked = 0
            var read = 0
            screen.main {
                val below30 = screen.root.imeState.below30
                val ask = below30.layOutAgain
                below30.layOutAgain = { asked++; ask(it) }
                val end = below30.visibleBottom
                below30.visibleBottom = VisibleBottom { read++; end.of(it) }
            }
            // The events, questions and readings are those since the last line.
            fun list(step: String) {
                SystemClock.sleep(1500)
                val told = screen.read {
                    "open=${screen.isOpen()} height=${screen.height()} page's field focused=${screen.field.isFocused} editor in the page's window=" +
                        "${screen.decor.findFocus()?.onCheckIsTextEditor()} keeps=${screen.root.imeState.below30.pageKeepsKeyboard} asked=$asked read=$read events=${screen.events}"
                        .also { asked = 0; read = 0; screen.events.clear() }
                }
                screen.list("$state, $step, $told")
            }
            try {
                screen.openKeyboard(screen.field)
                list("page's field")
                val field = screen.openInDialog(sheet = true)
                list("sheet is there")
                screen.openKeyboard(field)
                list("sheet's field")
                when (close) {
                    "hide" -> screen.main {
                        screen.activity.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(field.windowToken, 0)
                    }
                    "Back" -> screen.back()
                    else -> screen.main { screen.root.dismissSheetDialog(notifyJs = false) }
                }
                list("afterwards")
                if (close != "dismiss") {
                    screen.main { screen.root.dismissSheetDialog(notifyJs = false) }
                    list("sheet has gone")
                }
            } finally {
                screen.close()
            }
        }
    }
}
