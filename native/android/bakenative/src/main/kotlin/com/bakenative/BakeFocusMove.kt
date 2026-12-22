package com.bakenative

import android.content.Context
import android.view.inputmethod.InputMethodManager

/**
 * A focused field that its row takes out of the window in a commit. When the same commit attaches it
 * again, it was a move to another parent: the field gets focus and selection back, and the app hears
 * nothing. Otherwise it was removed or hidden, and the blur is reported.
 */
internal class BakeFocusMove(private val host: BakeViewHost, private val field: BakeTextInput) {
    private val start = field.selectionStart
    private val end = field.selectionEnd
    private val root = field.rootView
    private val token = field.windowToken

    init {
        field.focusMoving = true
    }

    fun resume() {
        if (!field.isAttachedToWindow) return
        host.focusMove = null
        val took = field.requestFocus()
        if (took && start >= 0) field.setSelection(start.coerceAtMost(field.length()), end.coerceAtMost(field.length()))
        field.focusMoving = false
        if (!took) blurred()
    }

    /** The commit ended. */
    fun finish() {
        if (host.focusMove !== this) return
        host.focusMove = null
        field.focusMoving = false
        blurred()
    }

    private fun blurred() {
        field.onFocusChangeListener?.onFocusChange(field, false)
        if (token == null) return
        host.mainHandler.post {
            if (root.findFocus() !is android.widget.EditText) {
                val imm = host.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.hideSoftInputFromWindow(token, 0)
            }
        }
    }
}

internal fun BakeViewHost.beginFocusMove(field: BakeTextInput) {
    val move = BakeFocusMove(this, field)
    focusMove = move
    // Runs before the focus commands of this commit, so a blur comes before the next focus.
    batchRegistry.afterBatch { move.finish() }
}
