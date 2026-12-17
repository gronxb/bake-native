package com.bakenative

import android.content.Context
import android.text.Editable
import android.text.Spannable
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import android.view.inputmethod.TextAttribute
import android.widget.EditText

internal fun composingText(text: CharSequence?): String? {
    val t = text as? Spannable ?: return null
    val a = BaseInputConnection.getComposingSpanStart(t)
    val b = BaseInputConnection.getComposingSpanEnd(t)
    return if (a >= 0 && b > a) t.subSequence(a, b).toString() else null
}

internal fun isComposing(text: CharSequence?): Boolean = composingText(text) != null

internal fun BakeTextInput.handleAfterTextChanged(s: Editable?) {
    val value = s?.toString() ?: ""
    val marked = composingText(s)
    val sig = value to marked
    if (sig == lastInputSig) return
    val activeEdit = currentEdit
    val wasComposing = composingSent
    val prevMarked = lastMarkedText
    val onlyClearedSpan = activeEdit == null && wasComposing && marked == null && lastInputSig?.first == value
    lastInputSig = sig
    composingSent = marked != null
    if (marked != null) lastMarkedText = marked
    when {
        onlyClearedSpan -> emitCompositionEnd(prevMarked)
        activeEdit == null -> emitInputEvent(value, inputType = "", data = null, isComposing = marked != null)
        else -> {
            emitInputForEdit(value, activeEdit, isComposing = marked != null)
            if (wasComposing && marked == null) {
                emitCompositionEnd(activeEdit.data.ifEmpty { prevMarked })
            }
        }
    }
    if (marked == null) flushPendingSubmit()
}

internal fun BakeTextInput.handleEditorAction(actionId: Int, event: KeyEvent?): Boolean {
    if (isMultiline) return false
    if (event != null && event.action != KeyEvent.ACTION_DOWN) return true
    if (actionId == EditorInfo.IME_ACTION_NEXT || actionId == EditorInfo.IME_ACTION_PREVIOUS) {
        return false
    }
    if (currentEdit != null) {
        performSubmitAction()
    } else {
        applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.SUBMIT)) {
            performSubmitAction()
            true
        }
    }
    return event != null || (currentEdit != null && actionId != EditorInfo.IME_ACTION_DONE)
}

internal fun BakeTextInput.performSubmitAction() {
    if (isComposing(text)) {
        submitPending = true
        postDelayed({ flushPendingSubmit() }, 300L)
    } else {
        submitValue()
    }
}

internal fun BakeTextInput.flushPendingSubmit() {
    if (!submitPending) return
    submitPending = false
    submitValue()
}

/** Sends change (if the value moved) and submit, then ends editing as the iOS field's return
 *  key does (resignFirstResponder): a single-line field blurs and closes the keyboard whatever
 *  its enterKeyHint, unless the submit handler has already moved focus to another view. */
private fun BakeTextInput.submitValue() {
    val cur = text?.toString() ?: ""
    if (cur != lastCommittedValue) {
        lastCommittedValue = cur
        onChangeListener?.invoke(cur)
    }
    onSubmitListener?.invoke(cur)
    if (!isMultiline && hasFocus()) endEditing(this)
}

private fun BakeTextInput.dispatchSoftEvent(type: String, payload: Double, extra: Any?): Int =
    softEditDispatcher?.invoke(type, payload, extra) ?: 0

internal fun BakeTextInput.emitKeyEvent(edit: SoftTextEdit, down: Boolean, composing: Boolean): Int {
    val dom = domKeyForEdit(edit)
    val extra = linkedMapOf<String, Any?>(
        "key" to dom.key,
        "code" to dom.code,
        "keyCode" to dom.keyCode.toDouble(),
        "isComposing" to composing,
        "value" to (text?.toString() ?: ""),
    )
    val dispatcher = softEditDispatcher
    if (dispatcher != null) {
        return dispatcher(if (down) "keydown" else "keyup", dom.keyCode.toDouble(), extra)
    }
    if (down) {
        onKeyDownListener?.invoke(extra)
    }
    return 0
}

private fun BakeTextInput.beforeInputMap(
    inputType: String,
    data: String?,
    isComposing: Boolean,
    cancelable: Boolean,
): Map<String, Any?> = linkedMapOf<String, Any?>(
    "inputType" to inputType,
    "data" to data,
    "isComposing" to isComposing,
    "cancelable" to cancelable,
    "value" to (text?.toString() ?: ""),
)

internal fun BakeTextInput.emitCompositionEnd(data: String) {
    dispatchSoftEvent("compositionend", 0.0, linkedMapOf<String, Any?>("data" to data))
}

private fun BakeTextInput.emitInputForEdit(value: String, edit: SoftTextEdit, isComposing: Boolean) {
    val (inputType, dataVal) = BakeTextInputLogic.inputEventMapping(edit)
    emitInputEvent(value, inputType, dataVal, isComposing || edit.kind == SoftTextEdit.Kind.COMPOSITION)
}

private fun BakeTextInput.emitInputEvent(value: String, inputType: String, data: String?, isComposing: Boolean) {
    val dispatcher = softEditDispatcher
    if (dispatcher != null) {
        val obj = linkedMapOf<String, Any?>(
            "value" to value,
            "inputType" to inputType,
            "data" to data,
            "isComposing" to isComposing,
        )
        dispatcher("input", 0.0, obj)
    } else {
        onTextChangedListener?.invoke(value)
    }
}

private fun BakeTextInput.allowEdit(edit: SoftTextEdit): Boolean {
    if (edit.kind == SoftTextEdit.Kind.COMPOSITION) {
        emitKeyEvent(edit, down = true, composing = true)
        if (!composingSent) {
            dispatchSoftEvent("compositionstart", 0.0, linkedMapOf<String, Any?>("data" to ""))
            composingSent = true
        }
        lastMarkedText = edit.data
        dispatchSoftEvent("compositionupdate", 0.0, linkedMapOf<String, Any?>("data" to edit.data))
        dispatchSoftEvent(
            "beforeinput",
            0.0,
            beforeInputMap("insertCompositionText", edit.data, isComposing = true, cancelable = false),
        )
        return true
    }
    val keyFlags = emitKeyEvent(edit, down = true, composing = false)
    if ((keyFlags and 2) != 0) return false
    if (edit.kind == SoftTextEdit.Kind.SUBMIT) return true
    val (inputType, dataVal) = when (edit.kind) {
        SoftTextEdit.Kind.INSERT_TEXT -> "insertText" to edit.data
        SoftTextEdit.Kind.DELETE_BACKWARD -> "deleteContentBackward" to null
        SoftTextEdit.Kind.LINE_BREAK -> "insertLineBreak" to null
        else -> return true
    }
    val biFlags = dispatchSoftEvent(
        "beforeinput",
        0.0,
        beforeInputMap(inputType, dataVal, isComposing = false, cancelable = true),
    )
    return (biFlags and 2) == 0
}

internal inline fun BakeTextInput.applySoftEdit(
    requested: SoftTextEdit,
    sendUp: Boolean = true,
    apply: () -> Boolean,
): Boolean {
    if (currentEdit != null) return apply()
    val hasMarkedText = isComposing(text)
    val composing = requested.kind == SoftTextEdit.Kind.COMPOSITION || hasMarkedText
    val action = if (composing) SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, requested.data) else requested
    val hasCompositionText = composing && (hasMarkedText || requested.data.isNotEmpty()) &&
        (requested.kind == SoftTextEdit.Kind.COMPOSITION || requested.kind == SoftTextEdit.Kind.INSERT_TEXT)
    val notified = hasCompositionText && allowEdit(action)
    if (composing && !notified) emitKeyEvent(action, down = true, composing = true)
    if (!composing && !allowEdit(action)) {
        if (sendUp) emitKeyEvent(action, down = false, composing = false)
        return true
    }
    currentEdit = when {
        notified -> action
        requested.kind == SoftTextEdit.Kind.COMPOSITION -> requested.copy(kind = SoftTextEdit.Kind.INSERT_TEXT)
        else -> requested
    }
    try {
        return apply()
    } finally {
        currentEdit = null
        if (sendUp) emitKeyEvent(action, down = false, composing = composing)
    }
}

private fun BakeTextInput.notifyCompositionEnded() {
    if (composingSent && !isComposing(text)) {
        composingSent = false
        val value = text?.toString() ?: ""
        lastInputSig = value to null
        emitCompositionEnd(lastMarkedText)
    }
    if (!isComposing(text)) flushPendingSubmit()
}

private inline fun BakeTextInput.commitTextInternal(text: CharSequence?, apply: () -> Boolean): Boolean {
    val data = text?.toString().orEmpty()
    val kind = BakeTextInputLogic.classifyCommitText(data, isMultiline)
    return applySoftEdit(SoftTextEdit(kind, data)) {
        if (kind == SoftTextEdit.Kind.SUBMIT) onEditorAction(EditorInfo.IME_ACTION_UNSPECIFIED)
        val consumed = kind == SoftTextEdit.Kind.SUBMIT || apply()
        notifyCompositionEnded()
        consumed
    }
}

private fun BakeTextInput.keyEditForKeyEvent(event: KeyEvent): SoftTextEdit? {
    val kind = when (event.keyCode) {
        KeyEvent.KEYCODE_DEL -> SoftTextEdit.Kind.DELETE_BACKWARD
        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER ->
            if (isMultiline) SoftTextEdit.Kind.LINE_BREAK else SoftTextEdit.Kind.SUBMIT
        else -> {
            val unicode = event.unicodeChar
            if (unicode <= 0 || Character.isISOControl(unicode) ||
                event.isCtrlPressed || event.isMetaPressed || event.isAltPressed
            ) return null
            return SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, String(Character.toChars(unicode)), event.keyCode)
        }
    }
    return SoftTextEdit(kind, keyEventCode = event.keyCode)
}

internal fun BakeTextInput.dispatchSoftKeyEvent(
    event: KeyEvent,
    superDispatch: (KeyEvent) -> Boolean,
): Boolean {
    if (currentEdit != null) return superDispatch(event)
    return when (event.action) {
        KeyEvent.ACTION_DOWN -> {
            val requested = keyEditForKeyEvent(event) ?: return superDispatch(event)
            val composing = isComposing(text)
            dispatchKeyDownEdit = if (composing) requested.copy(kind = SoftTextEdit.Kind.COMPOSITION) else requested
            applySoftEdit(requested, sendUp = false) {
                if (requested.kind == SoftTextEdit.Kind.SUBMIT) {
                    performSubmitAction()
                    true
                } else {
                    superDispatch(event)
                }
            }
            true
        }
        KeyEvent.ACTION_UP -> {
            val action = dispatchKeyDownEdit?.takeIf { it.keyEventCode == event.keyCode }
                ?: return superDispatch(event)
            dispatchKeyDownEdit = null
            emitKeyEvent(action, down = false, composing = action.kind == SoftTextEdit.Kind.COMPOSITION)
            true
        }
        else -> superDispatch(event)
    }
}

internal fun BakeTextInput.createSoftInputConnection(
    ic: InputConnection,
    outAttrs: EditorInfo,
): InputConnection {
    if (isMultiline && (imeOptions and EditorInfo.IME_MASK_ACTION) != EditorInfo.IME_ACTION_UNSPECIFIED) {
        outAttrs.imeOptions = outAttrs.imeOptions and EditorInfo.IME_FLAG_NO_ENTER_ACTION.inv()
    }
    val host = this
    return object : InputConnectionWrapper(ic, false) {
        private var keyDown: SoftTextEdit? = null

        override fun finishComposingText(): Boolean =
            super.finishComposingText().also { host.notifyCompositionEnded() }

        override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean =
            host.commitTextInternal(text) { super.commitText(text, newCursorPosition) }

        override fun commitText(text: CharSequence, newCursorPosition: Int, attr: TextAttribute?): Boolean =
            host.commitTextInternal(text) { super.commitText(text, newCursorPosition, attr) }

        override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean =
            host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, text?.toString().orEmpty())) {
                super.setComposingText(text, newCursorPosition)
            }

        override fun setComposingText(text: CharSequence, newCursorPosition: Int, attr: TextAttribute?): Boolean =
            host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, text.toString())) {
                super.setComposingText(text, newCursorPosition, attr)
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
}

/**
 * Dismisses the active soft keyboard and clears focus from a focused [EditText] when the user
 * drags a scrollable container or taps outside the field (matching Chromium/mobile behavior).
 */
internal fun dismissKeyboardForUserInteraction(source: View) {
    val focused = source.rootView?.findFocus() as? EditText ?: return
    if (focused === source) return
    endEditing(focused, source)
}

/**
 * Clears [focused]'s focus and hides the soft keyboard. In touch mode a plain clearFocus() hands
 * focus to the first focusable view, often another field that keeps the keyboard up; the root
 * blocks its descendants while the focus clears so nothing takes it.
 */
internal fun endEditing(focused: EditText, source: View = focused) {
    val root = source.rootView
    val rootGroup = root as? ViewGroup
    val prevFocusability = rootGroup?.descendantFocusability
    if (rootGroup != null) {
        rootGroup.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    }
    try {
        focused.clearFocus()
    } finally {
        if (rootGroup != null && prevFocusability != null) {
            rootGroup.descendantFocusability = prevFocusability
        }
    }
    val imm = source.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    val token = focused.windowToken ?: source.windowToken
    if (token != null) {
        imm?.hideSoftInputFromWindow(token, 0)
    }
}
