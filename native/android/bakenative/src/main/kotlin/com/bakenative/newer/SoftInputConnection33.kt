package com.bakenative.newer

import android.view.inputmethod.InputConnection
import android.view.inputmethod.TextAttribute
import androidx.annotation.RequiresApi
import com.bakenative.BakeSoftInputConnection
import com.bakenative.BakeTextInput
import com.bakenative.SoftTextEdit
import com.bakenative.applySoftEdit
import com.bakenative.commitTextInternal

/** The overloads that keyboards call from Android 13. The blocks are inlined, so they are no lambdas. */
@RequiresApi(33)
internal class SoftInputConnection33(host: BakeTextInput, ic: InputConnection) : BakeSoftInputConnection(host, ic) {
    override fun commitText(text: CharSequence, newCursorPosition: Int, attr: TextAttribute?): Boolean =
        host.commitTextInternal(text) { super.commitText(text, newCursorPosition, attr) }

    override fun setComposingText(text: CharSequence, newCursorPosition: Int, attr: TextAttribute?): Boolean =
        host.applySoftEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, text.toString())) {
            super.setComposingText(text, newCursorPosition, attr)
        }
}
