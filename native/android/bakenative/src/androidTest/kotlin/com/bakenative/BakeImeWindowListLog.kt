package com.bakenative

import android.app.Dialog
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import android.widget.EditText
import org.junit.Test

/** Only a log: which windows of this app the system has in each state, with name and type. No statement is checked. */
class BakeImeWindowListLog {
    private fun ImeTestScreen.list(state: String) {
        SystemClock.sleep(1000)
        val dump = shell("dumpsys window windows")
        val entry = Regex(" Window\\{(\\S+) [^}]*\\}:")
        val windows = entry.findAll(dump).associate { it.value to dump.substring(it.range.last + 1).substringBefore("Requested w=") }
            .filter { (name, text) -> "com.bakenative.test" in name || BakeImeWindow.TITLE in name || "package=com.bakenative.test" in text }
            .map { (name, text) -> "${name.trim()} ${Regex("ty=\\w+").find(text)?.value} ${Regex("sim=\\{[^}]*\\}").find(text)?.value}" }
        Log.i("ImeDiag", "windows, $state, keyboard=${keyboardIsShown()}: ${windows.size} $windows")
    }

    @Test
    fun theWindowsInEachState() {
        for ((mode, name) in ImeTestScreen.MODES) {
            fun page(what: String, test: (ImeTestScreen) -> Unit) {
                val screen = ImeTestScreen(mode)
                try {
                    screen.list("$name, $what, before")
                    test(screen)
                } finally {
                    screen.close()
                }
            }
            page("the page's field") { screen ->
                screen.main { screen.field.requestFocus() }
                screen.list("$name, the page's field has the focus")
                screen.main { screen.hostField.requestFocus() }
                screen.list("$name, the page's field has lost the focus")
            }
            page("the host's field") { screen ->
                screen.main { screen.hostField.requestFocus() }
                screen.list("$name, the host's field has the focus")
            }
            for (ours in listOf(true, false)) page("host dialog, our field first=$ours") { screen ->
                if (ours) screen.main { screen.field.requestFocus() }
                val dialog = screen.read {
                    Dialog(screen.activity).apply {
                        val field = EditText(screen.activity)
                        setContentView(field, ViewGroup.LayoutParams(600, LayoutParams.WRAP_CONTENT))
                        window!!.setSoftInputMode(LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
                        field.requestFocus()
                        show()
                    }
                }
                screen.list("$name, host dialog, our field first=$ours")
                screen.main { dialog.dismiss() }
                screen.list("$name, host dialog has gone, our field first=$ours")
            }
            for (sheet in listOf(true, false)) page(if (sheet) "sheet" else "modal") { screen ->
                screen.main { screen.field.requestFocus() }
                val field = screen.openInDialog(sheet)
                screen.list("$name, sheet=$sheet")
                screen.main { field.requestFocus() }
                screen.list("$name, sheet=$sheet, its field has the focus")
                screen.main { if (sheet) screen.root.dismissSheetDialog(notifyJs = false) else screen.root.dismissModalDialog(clearNativeViewport = false) }
                screen.list("$name, sheet=$sheet has gone")
            }
        }
        theStepsOfNoWindowIsLeftBehind()
    }

    /** The steps and waits of BakeImeDeviceTest.noWindowIsLeftBehind, with the complete list after each. */
    private fun theStepsOfNoWindowIsLeftBehind() {
        val ends = listOf<Pair<String, (ImeTestScreen) -> Unit>>(
            "blur" to { it.main { it.root.handleKeyboardModuleCallTyped("dismiss") } },
            "detach" to { it.main { (it.root.parent as ViewGroup).removeView(it.root) } },
            "dialog" to { it.main { it.root.dismissModalDialog(clearNativeViewport = false) } },
            "finish" to { it.close() },
        )
        for ((name, end) in ends) {
            val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
            val target = if (name == "dialog") screen.openInDialog(sheet = false) else screen.field
            screen.list("left behind, $name, before the keyboard")
            screen.openKeyboard(target)
            screen.list("left behind, $name, keyboard open")
            end(screen)
            screen.list("left behind, $name, after its end")
            if (name == "dialog") {
                screen.main { screen.hostField.requestFocus() }
                screen.list("left behind, $name, then the host's field has the focus")
            }
            if (!screen.activity.isDestroyed) screen.close()
            screen.list("left behind, $name, after the activity")
        }
    }
}
