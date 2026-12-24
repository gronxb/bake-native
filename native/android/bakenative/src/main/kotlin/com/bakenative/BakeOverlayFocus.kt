package com.bakenative

import android.content.Context
import android.view.View
import android.view.ViewTreeObserver
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

/**
 * The focused view of a layer that goes from the card to the modal's window or back, or null.
 * The layers from [firstInWindow] on belong to the modal's window. A layer that only just opened has no
 * window to leave. Allocates nothing.
 */
internal fun BakeNativeRootView.focusThatChangesWindow(
    entries: ArrayList<ResolvedOverlaySlot>,
    activeCount: Int,
    firstInWindow: Int,
): View? {
    val window = modalState.container
    for (i in 0 until activeCount) {
        val layer = entries[i].view as? View ?: continue
        val isInWindow = window != null && layer.parent === window
        if (isInWindow == (i >= firstInWindow) || !BakeHoistedOverlays.isHoisted(layer)) continue
        layer.findFocus()?.let { return it }
    }
    return null
}

/**
 * Runs [move], which takes [focused] to another window. Android takes the focus from a view that leaves its
 * window, but the core keeps it there: [focused] gets it back, and the app sees no blur and no focus event.
 */
internal fun BakeNativeRootView.keepFocus(focused: View, move: () -> Unit) {
    val field = focused as? EditText
    val typing = field != null && imeBottomInsetPx > 0
    val selectionStart = field?.selectionStart ?: -1
    val selectionEnd = field?.selectionEnd ?: -1
    val listener = focused.onFocusChangeListener
    focused.onFocusChangeListener = null
    try {
        move()
        focused.requestFocus()
    } finally {
        focused.onFocusChangeListener = listener
    }
    if (!focused.isFocused) {
        listener?.onFocusChange(focused, false)
        return
    }
    if (field != null && selectionStart >= 0) field.setSelection(selectionStart, selectionEnd)
    if (typing) showKeyboardInItsWindow(focused)
}

/** The keyboard of the old window closed with it. The new window can ask for one only once it has the focus. */
private fun showKeyboardInItsWindow(field: View) {
    fun show() {
        field.post {
            if (!field.isFocused || !field.isShown) return@post
            val imm = field.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            @Suppress("DEPRECATION")
            imm?.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
        }
    }
    if (field.hasWindowFocus()) return show()
    field.viewTreeObserver.addOnWindowFocusChangeListener(object : ViewTreeObserver.OnWindowFocusChangeListener {
        override fun onWindowFocusChanged(hasFocus: Boolean) {
            if (!hasFocus) return
            field.viewTreeObserver.removeOnWindowFocusChangeListener(this)
            show()
        }
    })
}
