package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The cases of ComposedTextControlTest on a device, with the same expectations: a value from JavaScript in the middle
 * of a Korean syllable (#771), with a keyboard that listens to Android.
 */
class ComposedTextControlDeviceTest {
    private val events = ArrayList<String>()
    private var onInput: (String) -> Unit = {}
    private val screen = ComposedTextScreen()
    private val field = screen.field.apply {
        setSoftEditDispatcher { type, _, extra ->
            val data = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            if (type == "input") events += "input:${data["value"]}"
            if (type.startsWith("composition")) events += "$type:${data["data"]}"
            if (type == "input") onInput(data["value"].toString())
            1
        }
    }
    private val keyboard = screen.keyboard()

    private fun type(letters: String) = letters.forEach { keyboard.press(it.toString()) }

    private fun report() = "events: $events; the keyboard was told: ${keyboard.told}"

    @After
    fun close() = screen.close()

    @Test
    fun aWordArrivesComplete() = screen.onMain {
        type("ㅎㅏㄴㄱㅡㄹ")
        keyboard.finish()
        assertEquals(report(), "한글", field.text.toString())
    }

    /** A chat field: the message is sent, and the app clears the field while the last syllable is still open. */
    @Test
    fun aFieldClearedDuringASyllableStartsEmpty() = screen.onMain {
        type("ㅎㅏㄴ")
        field.applyControlValue("", false)
        type("ㄱㅡㄹ")
        keyboard.finish()
        assertEquals(report(), "글", field.text.toString())
    }

    /** The next key continues the syllable the app has just removed, unless the keyboard hears of it. */
    @Test
    fun aClearedSyllableIsNotContinued() = screen.onMain {
        type("ㅎㅏ")
        field.applyControlValue("", false)
        type("ㄴ")
        assertEquals(report(), "ㄴ", field.text.toString())
    }

    /** The caret does not move here, so a moved caret cannot be what tells the keyboard. */
    @Test
    fun theKeyboardHearsThatAValueOfTheSameLengthEndedTheSyllable() = screen.onMain {
        type("ㅎㅏ")
        keyboard.told.clear()
        field.applyControlValue("ㅎ", false)
        assertEquals("caret=1 composed=-1..-1", keyboard.told.lastOrNull())
    }

    @Test
    fun theKeyboardHearsThatAValueOfAnotherLengthEndedTheSyllable() = screen.onMain {
        type("ㅎㅏ")
        keyboard.told.clear()
        field.applyControlValue("안녕", false)
        assertEquals("caret=2 composed=-1..-1", keyboard.told.lastOrNull())
    }

    /** The app sets the value in its change handler, while the keyboard's own batch edit is still open. */
    @Test
    fun aValueSetInsideTheKeyIsToldOnceWhenTheKeyIsDone() = screen.onMain {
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
    fun theSameValueTellsTheKeyboardNothing() = screen.onMain {
        type("ㅎㅏ")
        keyboard.told.clear()
        field.applyControlValue("하", false)
        assertEquals(emptyList<String>(), keyboard.told)
        type("ㄴ")
        assertEquals(report(), "한", field.text.toString())
    }

    /** What the user sees after it: the next letter begins a new syllable, it does not bring the old one back. */
    @Test
    fun theNextLetterAfterAValueOfTheSameLengthBeginsANewSyllable() = screen.onMain {
        type("ㅎㅏ")
        events.clear()
        field.applyControlValue("ㅎ", false)
        type("ㄴ")
        assertEquals(report(), "ㅎㄴ", field.text.toString())
    }
}
