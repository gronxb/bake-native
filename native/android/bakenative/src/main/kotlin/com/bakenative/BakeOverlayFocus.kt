package com.bakenative

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

/**
 * The focused view of a layer that is about to get another parent, or null. The layers from [firstInWindow] on
 * belong to the modal's window, the ones below to the card's container. A layer that only just opened leaves the
 * page: the core gave it the focus in the same commit, and Android plays that before the layer moves.
 * Allocates nothing.
 */
internal fun BakeNativeRootView.focusThatMoves(
    entries: ArrayList<ResolvedOverlaySlot>,
    activeCount: Int,
    firstInWindow: Int,
): View? {
    for (i in 0 until activeCount) {
        val layer = entries[i].view as? View ?: continue
        val place: ViewGroup? = if (i >= firstInWindow) modalState.container else modalState.inlineContainer
        if (place != null && layer.parent === place) continue
        layer.findFocus()?.let { return it }
    }
    return null
}

/**
 * Runs [move], which gives a layer around [focused] another parent. Android takes the focus from a view that
 * leaves its parent, but the core keeps it there: [focused] gets it back, and the app sees no blur and no focus event.
 * Android then gives the focus to the first field of the window that the layer leaves, also to one of the host app.
 * When the layer goes to another window, that field would keep it and show a cursor, so nothing takes it meanwhile.
 */
internal fun BakeNativeRootView.keepFocus(focused: View, move: () -> Unit) {
    val field = focused as? EditText
    val typing = field != null && imeBottomInsetPx > 0
    val selectionStart = field?.selectionStart ?: -1
    val selectionEnd = field?.selectionEnd ?: -1
    val listener = focused.onFocusChangeListener
    focused.onFocusChangeListener = null
    val left = focused.rootView
    try {
        if (left is ViewGroup) left.withBlockedDescendants(move) else move()
        focused.requestFocus()
    } finally {
        focused.onFocusChangeListener = listener
    }
    if (!focused.isFocused) {
        listener?.onFocusChange(focused, false)
        return
    }
    if (field != null && selectionStart >= 0) field.setSelection(selectionStart, selectionEnd)
    if (typing) showKeyboardSoon(focused)
}

/**
 * Shows the keyboard for [field] at the end of this turn, when its layer is in place. Android refuses that while
 * the window of a layer that just opened has no focus yet, so then the field asks again once it has.
 */
internal fun showKeyboardSoon(field: View) = askSoon(field, ::askForKeyboard)

/** As [showKeyboardSoon], for a keyboard that a field of the closed layer has left open. Below API 30 it would stay. */
internal fun hideKeyboardSoon(field: View) = askSoon(field, ::askForNoKeyboard)

/** The last wish for a field counts: an older one that still waits for the window must not undo it. */
private fun askSoon(field: View, wish: (View) -> Boolean) {
    val input = field as? BakeTextInput
    val turn = if (input == null) 0 else ++input.keyboardWishes
    val ask = { if (input != null && input.keyboardWishes != turn) true else wish(field) }
    field.post {
        if (ask() || field.hasWindowFocus()) return@post
        field.viewTreeObserver.addOnWindowFocusChangeListener(object : ViewTreeObserver.OnWindowFocusChangeListener {
            override fun onWindowFocusChanged(hasFocus: Boolean) {
                if (!hasFocus) return
                field.viewTreeObserver.removeOnWindowFocusChangeListener(this)
                field.post { ask() }
            }
        })
    }
}

/** False when Android refuses. A field that lost the focus or is hidden has nothing left to ask for. */
private fun askForKeyboard(field: View): Boolean {
    if (!field.isFocused || !field.isShown) return true
    val imm = field.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager ?: return true
    @Suppress("DEPRECATION")
    return imm.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT)
}

private fun askForNoKeyboard(field: View): Boolean {
    if (!field.isFocused || !field.isShown) return true
    val imm = field.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager ?: return true
    return imm.hideSoftInputFromWindow(field.windowToken, 0)
}
