package com.bakenative

import android.os.Build
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Korean text that a keyboard composes (#771): the calls a keyboard makes for each syllable, on the field's own
 * InputConnection. A field that JavaScript controls can get a value in the middle of a syllable.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35])
class ComposedTextTest {
    private val events = ArrayList<String>()
    private val field = BakeTextInput(RuntimeEnvironment.getApplication()).apply {
        setSoftEditDispatcher { type, _, extra ->
            val data = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            when (type) {
                "input" -> events += "input:${data["value"]}"
                "compositionstart", "compositionend" -> events += "$type:${data["data"]}"
            }
            1
        }
    }
    private val keyboard = field.onCreateInputConnection(EditorInfo())!!

    /** The syllable so far. Keyboards call the longer overload from Android 13. */
    private fun compose(text: String) {
        if (Build.VERSION.SDK_INT >= 33) keyboard.setComposingText(text, 1, null) else keyboard.setComposingText(text, 1)
    }

    private fun commit(text: String) {
        if (Build.VERSION.SDK_INT >= 33) keyboard.commitText(text, 1, null) else keyboard.commitText(text, 1)
    }

    /** The text, the caret and the part that is being composed. */
    private fun state(): String {
        val text = field.text!!
        val composed = BaseInputConnection.getComposingSpanStart(text)..BaseInputConnection.getComposingSpanEnd(text)
        return "$text caret=${field.selectionStart} composed=$composed"
    }

    @Test
    fun aWordOfTwoSyllablesArrivesComplete() {
        for (part in listOf("ㅎ", "하", "한")) compose(part)
        assertEquals("한 caret=1 composed=0..1", state())
        commit("한")
        for (part in listOf("ㄱ", "그", "글")) compose(part)
        keyboard.finishComposingText()
        assertEquals("$events", "한글 caret=2 composed=-1..-1", state())
    }

    @Test
    fun theSameValueFromJavaScriptDoesNotEndASyllable() {
        compose("하")
        field.applyControlValue("하", false)
        assertEquals("하 caret=1 composed=0..1", state())
        compose("한")
        assertEquals("$events", "한 caret=1 composed=0..1", state())
    }

    /** A render that is one key behind the keyboard, as after an asynchronous state update. */
    @Test
    fun anOlderValueFromJavaScriptDoesNotDoubleASyllable() {
        compose("ㅎ")
        compose("하")
        field.applyControlValue("ㅎ", false)
        val between = state()
        compose("한")
        keyboard.finishComposingText()
        assertEquals("after the older value: $between; events: $events", "한", field.text.toString())
    }

    @Test
    fun anOlderValueAfterAFinishedSyllableDoesNotDoubleTheNextOne() {
        compose("한")
        commit("한")
        compose("ㄱ")
        compose("그")
        field.applyControlValue("한ㄱ", false)
        val between = state()
        compose("글")
        keyboard.finishComposingText()
        assertEquals("after the older value: $between; events: $events", "한글", field.text.toString())
    }
}
