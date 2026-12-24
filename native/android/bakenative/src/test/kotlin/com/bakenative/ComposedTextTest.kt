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
                "keydown" -> if (data["key"] == "Enter") events += "Enter"
            }
            1
        }
        setSubmitHandler { events += "submit:$it" }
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

    /** A keyboard that ends the word itself, then presses its return key: the field sees no open word any more. */
    @Test
    fun theReturnKeyAfterTheKeyboardEndedTheWordSubmitsItOnce() {
        compose("한")
        keyboard.finishComposingText()
        events.clear()
        keyboard.performEditorAction(EditorInfo.IME_ACTION_SEARCH)
        assertEquals(listOf("Enter", "submit:한"), events)
    }

    /**
     * A keyboard that presses its return key with the word still open. The page sees no Enter, as in a browser. The
     * field waits for the end of the word and submits all of it, once.
     */
    @Test
    fun theReturnKeyInsideAWordSubmitsItOnceWhenTheWordHasEnded() {
        val endings = listOf<Pair<String, () -> Unit>>(
            "finishComposingText" to { keyboard.finishComposingText() },
            "commitText" to { commit("한") },
        )
        for ((name, end) in endings) {
            field.setText("")
            compose("하")
            compose("한")
            events.clear()
            keyboard.performEditorAction(EditorInfo.IME_ACTION_SEARCH)
            assertEquals("$name: the word is still open", emptyList<String>(), events)
            end()
            assertEquals("$name: $events", listOf("submit:한"), events.filter { it == "Enter" || it.startsWith("submit") })
        }
    }

    @Test
    fun theSameValueFromJavaScriptDoesNotEndASyllable() {
        compose("하")
        field.applyControlValue("하", false)
        assertEquals("하 caret=1 composed=0..1", state())
        compose("한")
        assertEquals("$events", "한 caret=1 composed=0..1", state())
    }

    /**
     * An app that sets an older value after the newest key. The app's value wins and ends the syllable, without a
     * compositionend. A keyboard that goes on with the syllable starts a new one behind it. React in Chromium does the
     * same: src/test/chromium/composed-text.txt, "app sets an older value".
     */
    @Test
    fun anOlderValueFromJavaScriptWinsAndEndsTheSyllable() {
        compose("ㅎ")
        compose("하")
        field.applyControlValue("ㅎ", false)
        assertEquals("ㅎ caret=1 composed=-1..-1", state())
        compose("한")
        assertEquals("ㅎ한 caret=2 composed=1..2", state())
        assertEquals(listOf("compositionstart:", "input:ㅎ", "input:하", "compositionstart:", "input:ㅎ한"), events)
    }

    /** The same in the second syllable: "app sets an older value, second syllable". */
    @Test
    fun anOlderValueKeepsTheFinishedSyllable() {
        compose("한")
        commit("한")
        compose("ㄱ")
        compose("그")
        events.clear()
        field.applyControlValue("한ㄱ", false)
        assertEquals("한ㄱ caret=2 composed=-1..-1", state())
        compose("글")
        assertEquals("한ㄱ글 caret=3 composed=2..3", state())
        assertEquals(listOf("compositionstart:", "input:한ㄱ글"), events)
    }
}
