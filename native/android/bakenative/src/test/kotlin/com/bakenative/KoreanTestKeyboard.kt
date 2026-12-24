package com.bakenative

import android.content.Context
import android.os.Build
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowInputMethodManager

/**
 * A Korean keyboard for a unit test. It keeps the syllable it is building, as a real one does, and gives it up when
 * Android says that the field composes nothing any more (`updateSelection` without a composed part) or starts the
 * input again (`restartInput`). It never looks at the field's text. Use with [KeyboardMessages].
 */
internal class KoreanTestKeyboard(private val field: BakeTextInput) {
    /** What Android told the keyboard: `caret=1 composed=0..1`, `restart`. */
    val told = ArrayList<String>()
    private var syllable = ""
    private var connection: InputConnection

    init {
        // Android 9 looks the manager up by its instance, which the first request creates.
        field.context.getSystemService(Context.INPUT_METHOD_SERVICE)
        connection = field.onCreateInputConnection(EditorInfo())!!
        KeyboardMessages.keyboard = this
    }

    /** One key. A key that does not continue the syllable ends it and begins the next one. */
    fun press(letter: String) {
        val joined = SYLLABLES[syllable + letter]
        if (joined == null && syllable.isNotEmpty()) finish()
        syllable = joined ?: letter
        if (Build.VERSION.SDK_INT >= 33) {
            connection.setComposingText(syllable, 1, null)
        } else {
            connection.setComposingText(syllable, 1)
        }
    }

    fun finish() {
        syllable = ""
        connection.finishComposingText()
    }

    fun onUpdateSelection(caret: Int, composedStart: Int, composedEnd: Int) {
        told += "caret=$caret composed=$composedStart..$composedEnd"
        if (composedStart < 0) syllable = ""
    }

    fun onRestartInput() {
        told += "restart"
        syllable = ""
        connection = field.onCreateInputConnection(EditorInfo())!!
    }

    private companion object {
        val SYLLABLES = mapOf("ㅎㅏ" to "하", "하ㄴ" to "한", "ㄱㅡ" to "그", "그ㄹ" to "글")
    }
}

/** Passes Android's messages for the keyboard to the [KoreanTestKeyboard]. */
@Implements(InputMethodManager::class)
internal class KeyboardMessages : ShadowInputMethodManager() {
    @Implementation
    protected fun updateSelection(view: View, start: Int, end: Int, composedStart: Int, composedEnd: Int) {
        keyboard?.onUpdateSelection(end, composedStart, composedEnd)
    }

    @Implementation
    override fun restartInput(view: View) {
        keyboard?.onRestartInput()
    }

    companion object {
        var keyboard: KoreanTestKeyboard? = null
    }
}
