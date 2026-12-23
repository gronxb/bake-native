package com.bakenative

import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper

/** What a soft keyboard does to a [BakeTextInput]. `newer.SoftInputConnection33` adds the calls of Android 13. */
internal open class BakeSoftInputConnection(
    protected val host: BakeTextInput,
    ic: InputConnection,
) : InputConnectionWrapper(ic, false) {
    private var keyDown: SoftTextEdit? = null

    override fun finishComposingText(): Boolean =
        super.finishComposingText().also { host.notifyCompositionEnded() }

    override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean =
        host.commitTextInternal(text) { super.commitText(text, newCursorPosition) }

    override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean =
        host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, text?.toString().orEmpty())) {
            super.setComposingText(text, newCursorPosition)
        }

    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean =
        if (beforeLength > 0 && afterLength == 0) {
            host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.DELETE_BACKWARD)) {
                super.deleteSurroundingText(beforeLength, afterLength)
            }
        } else {
            super.deleteSurroundingText(beforeLength, afterLength)
        }

    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean =
        if (beforeLength > 0 && afterLength == 0) {
            host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.DELETE_BACKWARD)) {
                super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
            }
        } else {
            super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
        }

    override fun sendKeyEvent(event: KeyEvent): Boolean {
        when (event.action) {
            KeyEvent.ACTION_DOWN -> {
                val requested = host.keyEditForKeyEvent(event) ?: return super.sendKeyEvent(event)
                val composing = isComposing(host.text)
                keyDown = if (composing) requested.copy(kind = SoftTextEdit.Kind.COMPOSITION) else requested
                host.applySoftEdit(requested, sendUp = false) {
                    if (requested.kind == SoftTextEdit.Kind.SUBMIT) {
                        host.performSubmitAction()
                        true
                    } else {
                        host.onKeyDown(event.keyCode, event)
                    }
                }
            }
            KeyEvent.ACTION_UP -> {
                val action = keyDown?.takeIf { it.keyEventCode == event.keyCode }
                    ?: host.keyEditForKeyEvent(event)
                    ?: return super.sendKeyEvent(event)
                keyDown = null
                host.emitKeyEvent(action, down = false, composing = action.kind == SoftTextEdit.Kind.COMPOSITION)
            }
            else -> return super.sendKeyEvent(event)
        }
        return true
    }

    override fun performEditorAction(actionCode: Int): Boolean {
        if (actionCode == EditorInfo.IME_ACTION_NEXT || actionCode == EditorInfo.IME_ACTION_PREVIOUS) {
            return super.performEditorAction(actionCode)
        }
        return if (host.isMultiline) {
            host.commitTextInternal("\n") { super.commitText("\n", 1) }
        } else {
            host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.SUBMIT)) { super.performEditorAction(actionCode) }
        }
    }

    override fun setSelection(start: Int, end: Int): Boolean =
        super.setSelection(start, end).also { host.notifyCompositionEnded() }

    override fun endBatchEdit(): Boolean =
        super.endBatchEdit().also { host.notifyCompositionEnded() }
}
