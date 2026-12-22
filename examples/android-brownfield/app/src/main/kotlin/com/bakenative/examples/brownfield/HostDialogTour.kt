package com.bakenative.examples.brownfield

import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.PopupMenu

/**
 * Test switch: `adb shell settings put global bakenative_host_dialog 1`, then open react/keyboard.
 * Puts plain Android windows on top of a screen whose own field has the keyboard, one step every [STEP_MS].
 * tools/android-ime-probe/host-dialog.sh runs it and prints what the page was told in each step.
 */
internal class HostDialogTour private constructor(private val activity: Activity) {
    private val handler = Handler(Looper.getMainLooper())
    private val ime = activity.getSystemService(InputMethodManager::class.java)
    private var dialog: Dialog? = null
    private var menu: PopupMenu? = null
    private var count = 0

    private fun run() {
        // Posted: the page has no content yet when the Activity reports that it was created.
        handler.post {
            activity.window.decorView.viewTreeObserver.addOnWindowFocusChangeListener { Log.i(TAG, "page window focus=$it") }
        }
        step("open") { showOurs() }
        // Case 1: a host dialog whose own field takes the keyboard. Case 2: it goes away again.
        step("dialog-field") { dialog = fieldDialog().also { it.show() } }
        step("dialog-field-closed") { dialog?.dismiss() }
        step("reopen-1") { showOurs() }
        // Case 3: windows that take the focus for a moment and have no field.
        step("menu") { menu = PopupMenu(activity, field()).also { it.menu.add("One"); it.menu.add("Two"); it.show() } }
        step("menu-closed") { menu?.dismiss() }
        step("reopen-2") { showOurs() }
        step("alert") { dialog = AlertDialog.Builder(activity).setMessage("No field here").setPositiveButton("OK", null).show() }
        step("alert-closed") { dialog?.dismiss() }
        step("reopen-3") { showOurs() }
        step("hide") { ime.hideSoftInputFromWindow(field().windowToken, 0) }
        step("done") {}
    }

    private fun step(name: String, action: () -> Unit) {
        handler.postDelayed({
            if (activity.isDestroyed) return@postDelayed
            report()
            Log.i(TAG, "== $name")
            action()
        }, START_MS + STEP_MS * count++)
    }

    private fun fieldDialog() = Dialog(activity).apply {
        val input = EditText(activity).apply { hint = "Host field" }
        setTitle("Host dialog")
        setContentView(input, ViewGroup.LayoutParams(800, ViewGroup.LayoutParams.WRAP_CONTENT))
        window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
        input.requestFocus()
    }

    private fun showOurs() {
        val field = field()
        field.requestFocus()
        ime.showSoftInput(field, 0)
    }

    /** The page's first field: it stands above the form, so no keyboard covers it. */
    private fun field(): EditText = checkNotNull(find(activity.window.decorView)) { "the page has no field" }

    private fun find(view: View): EditText? {
        if (view is EditText) return view
        if (view !is ViewGroup) return null
        for (i in 0 until view.childCount) find(view.getChildAt(i))?.let { return it }
        return null
    }

    /** The state of the page's window at the end of a step. */
    private fun report() {
        val decor = activity.window.decorView
        val visible = Rect().also { decor.getWindowVisibleDisplayFrame(it) }
        Log.i(TAG, "settled focus=${decor.hasWindowFocus()} field=${field().isFocused} decor=${decor.height} visibleBottom=${visible.bottom}")
    }

    companion object {
        private const val TAG = "HostDialog"
        private const val START_MS = 5000L
        private const val STEP_MS = 4000L

        fun startIfAsked(activity: Activity) {
            if (Settings.Global.getInt(activity.contentResolver, "bakenative_host_dialog", 0) == 1) HostDialogTour(activity).run()
        }
    }
}
