package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** A value from JavaScript in the middle of a Korean syllable (#771), with a keyboard that listens to Android. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 35], shadows = [KeyboardMessages::class])
class ComposedTextControlTest {
    private val events = ArrayList<String>()
    private var onInput: (String) -> Unit = {}
    private val field = BakeTextInput(RuntimeEnvironment.getApplication()).apply {
        setSoftEditDispatcher { type, _, extra ->
            val data = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            if (type == "input") events += "input:${data["value"]}"
            if (type.startsWith("composition")) events += "$type:${data["data"]}"
            if (type == "input") onInput(data["value"].toString())
            1
        }
    }
    private val keyboard = KoreanTestKeyboard(field)

    private fun type(letters: String) = letters.forEach { keyboard.press(it.toString()) }

    private fun report() = "events: $events; the keyboard was told: ${keyboard.told}"

    @After
    fun forgetKeyboard() {
        KeyboardMessages.keyboard = null
    }

    @Test
    fun aWordArrivesComplete() {
        type("ㅎㅏㄴㄱㅡㄹ")
        keyboard.finish()
        assertEquals(report(), "한글", field.text.toString())
    }

    /** A chat field: the message is sent, and the app clears the field while the last syllable is still open. */
    @Test
    fun aFieldClearedDuringASyllableStartsEmpty() {
        type("ㅎㅏㄴ")
        field.applyControlValue("", false)
        type("ㄱㅡㄹ")
        keyboard.finish()
        assertEquals(report(), "글", field.text.toString())
    }

    /** The next key continues the syllable the app has just removed, unless the keyboard hears of it. */
    @Test
    fun aClearedSyllableIsNotContinued() {
        type("ㅎㅏ")
        field.applyControlValue("", false)
        type("ㄴ")
        assertEquals(report(), "ㄴ", field.text.toString())
    }

    /** The caret does not move here, so a moved caret cannot be what tells the keyboard. */
    @Test
    fun theKeyboardHearsThatAValueOfTheSameLengthEndedTheSyllable() {
        type("ㅎㅏ")
        keyboard.told.clear()
        field.applyControlValue("ㅎ", false)
        assertEquals("caret=1 composed=-1..-1", keyboard.told.lastOrNull())
    }

    @Test
    fun theKeyboardHearsThatAValueOfAnotherLengthEndedTheSyllable() {
        type("ㅎㅏ")
        keyboard.told.clear()
        field.applyControlValue("안녕", false)
        assertEquals("caret=2 composed=-1..-1", keyboard.told.lastOrNull())
    }

    /** The app sets the value in its change handler, while the keyboard's own batch edit is still open. */
    @Test
    fun aValueSetInsideTheKeyIsToldOnceWhenTheKeyIsDone() {
        type("ㅎ")
        keyboard.told.clear()
        var toldInsideTheKey = -1
        onInput = {
            onInput = {}
            field.applyControlValue("ㅎ", false)
            toldInsideTheKey = keyboard.told.size
        }
        type("ㅏ")
        assertEquals(0, toldInsideTheKey)
        assertEquals(listOf("caret=1 composed=-1..-1"), keyboard.told)
        type("ㄴ")
        assertEquals(report(), "ㅎㄴ", field.text.toString())
    }

    @Test
    fun theSameValueTellsTheKeyboardNothing() {
        type("ㅎㅏ")
        keyboard.told.clear()
        field.applyControlValue("하", false)
        assertEquals(emptyList<String>(), keyboard.told)
        type("ㄴ")
        assertEquals(report(), "한", field.text.toString())
    }

    /** The core sends a field its text style again when the app's default font is another one (#620). */
    @Test
    fun aTextStyleAndANewDefaultFontTellTheKeyboardNothing() {
        fun style() = field.applyTextStyle(0xFF000000.toInt(), 30f, 400, false, 0, 4f, 4f, 4f, 4f)
        style()
        type("ㅎㅏ")
        keyboard.told.clear()
        try {
            style()
            BakeTypefaceCache.setDefaultFamily("serif")
            style()
        } finally {
            BakeTypefaceCache.setDefaultFamily(null)
        }
        assertEquals(emptyList<String>(), keyboard.told)
        type("ㄴ")
        assertEquals(report(), "한", field.text.toString())
    }

    /** What the user sees after it: the next letter begins a new syllable, it does not bring the old one back. */
    @Test
    fun theNextLetterAfterAValueOfTheSameLengthBeginsANewSyllable() {
        type("ㅎㅏ")
        events.clear()
        field.applyControlValue("ㅎ", false)
        type("ㄴ")
        assertEquals(report(), "ㅎㄴ", field.text.toString())
    }
}
