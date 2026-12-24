package com.bakenative

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeTextInputLogicTest {

    @Test
    fun domKeyForEditMapsDigitsLettersSpaceAndFallback() {
        assertEquals(
            DomKeyInfo("5", "Digit5", '5'.code),
            domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "5", BakeTextInputLogic.KEYCODE_0 + 5)),
        )
        assertEquals(
            DomKeyInfo("2", "Digit2", '2'.code),
            domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "2", BakeTextInputLogic.KEYCODE_NUMPAD_0 + 2)),
        )
        assertEquals(
            DomKeyInfo("z", "KeyZ", 'Z'.code),
            domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "z", BakeTextInputLogic.KEYCODE_Z)),
        )
        assertEquals(
            DomKeyInfo(" ", "Space", 32),
            domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, " ", BakeTextInputLogic.KEYCODE_SPACE)),
        )
        assertEquals(
            DomKeyInfo("Enter", "Enter", 13),
            domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.SUBMIT)),
        )
        assertEquals(
            DomKeyInfo("Process", "", 229),
            domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, "한")),
        )
    }

    @Test
    fun traitsHelperComputesCorrectionFlagsAndAutofillHints() {
        assertEquals(BakeTextInputLogic.TYPE_TEXT_FLAG_NO_SUGGESTIONS, BakeTextInputTraitsHelper.correctionFlags(true, false))
        assertEquals(BakeTextInputLogic.TYPE_TEXT_FLAG_NO_SUGGESTIONS, BakeTextInputTraitsHelper.correctionFlags(false, null))
        assertEquals(BakeTextInputLogic.TYPE_TEXT_FLAG_AUTO_CORRECT, BakeTextInputTraitsHelper.correctionFlags(true, true))
        assertEquals(0, BakeTextInputTraitsHelper.correctionFlags(null, null))

        assertEquals("emailAddress", BakeTextInputTraitsHelper.autofillHint("email"))
        assertEquals("password", BakeTextInputTraitsHelper.autofillHint("current-password"))
        assertEquals("smsOTPCode", BakeTextInputTraitsHelper.autofillHint("one-time-code"))
        assertNull(BakeTextInputTraitsHelper.autofillHint("unknown-token"))
    }

    @Test
    fun parseOptionalBooleanSupportsBooleansAndStrings() {
        val obj = JSONObject(
            """{"bTrue":true,"bFalse":false,"sOn":"ON","sOff":"off","sOne":"1","sZero":"0","bad":"maybe","nil":null}"""
        )
        assertEquals(true, BakeTextInputLogic.parseOptionalBoolean(obj, "bTrue"))
        assertEquals(false, BakeTextInputLogic.parseOptionalBoolean(obj, "bFalse"))
        assertEquals(true, BakeTextInputLogic.parseOptionalBoolean(obj, "sOn"))
        assertEquals(false, BakeTextInputLogic.parseOptionalBoolean(obj, "sOff"))
        assertEquals(true, BakeTextInputLogic.parseOptionalBoolean(obj, "sOne"))
        assertEquals(false, BakeTextInputLogic.parseOptionalBoolean(obj, "sZero"))
        assertNull(BakeTextInputLogic.parseOptionalBoolean(obj, "bad"))
        assertNull(BakeTextInputLogic.parseOptionalBoolean(obj, "nil"))
        assertNull(BakeTextInputLogic.parseOptionalBoolean(obj, "missing"))
    }

    @Test
    fun parseTextInputPayloadAndComputeEffectiveInputFlags() {
        val initial = BakeTextInputTraits()
        val patch = BakeTextInputLogic.parseTextInputPayload(
            """{"placeholder":"Email","type":"email","autoCapitalize":"none","autoCorrect":"off","autoComplete":"email","enterKeyHint":"send","maxLength":64,"readOnly":true,"value":"a@b.c"}""",
            initial,
        )
        assertNotNull(patch)
        assertTrue(patch!!.traitsChanged)
        assertEquals("Email", patch.placeholder)
        assertEquals(64, patch.maxLength)
        assertTrue(patch.readOnly)
        assertEquals("a@b.c", patch.value)

        val flags = BakeTextInputLogic.computeEffectiveInputFlags(patch.traits)
        assertEquals(
            BakeTextInputLogic.TYPE_CLASS_TEXT or
                BakeTextInputLogic.TYPE_TEXT_VARIATION_EMAIL_ADDRESS or
                BakeTextInputLogic.TYPE_TEXT_FLAG_NO_SUGGESTIONS,
            flags.rawInputType,
        )
        assertTrue(flags.showSoftInputOnFocus)
        assertEquals(BakeTextInputLogic.IME_ACTION_SEND, flags.imeOptions)
        assertEquals("emailAddress", flags.autofillHint)

        // Password on numeric input mode
        val numericPwd = BakeTextInputLogic.computeEffectiveInputFlags(
            BakeTextInputTraits(isSecure = true, inputMode = "numeric"),
        )
        assertEquals(
            BakeTextInputLogic.TYPE_CLASS_NUMBER or BakeTextInputLogic.TYPE_NUMBER_VARIATION_PASSWORD,
            numericPwd.rawInputType,
        )

        // inputMode="none" suppresses soft keyboard
        val noKbd = BakeTextInputLogic.computeEffectiveInputFlags(BakeTextInputTraits(inputMode = "none"))
        assertFalse(noKbd.showSoftInputOnFocus)

        // Non-JSON rejected
        assertNull(BakeTextInputLogic.parseTextInputPayload("not json", initial))
    }

    @Test
    fun classifyCommitTextInputMappingAndBorderVisualMode() {
        assertEquals(SoftTextEdit.Kind.SUBMIT, BakeTextInputLogic.classifyCommitText("\n", isMultiline = false))
        assertEquals(SoftTextEdit.Kind.LINE_BREAK, BakeTextInputLogic.classifyCommitText("\n", isMultiline = true))
        assertEquals(SoftTextEdit.Kind.INSERT_TEXT, BakeTextInputLogic.classifyCommitText("x", isMultiline = false))

        assertEquals("insertText" to "a", BakeTextInputLogic.inputEventMapping(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "a")))
        assertEquals("deleteContentBackward" to null, BakeTextInputLogic.inputEventMapping(SoftTextEdit(SoftTextEdit.Kind.DELETE_BACKWARD)))
        assertEquals("insertLineBreak" to null, BakeTextInputLogic.inputEventMapping(SoftTextEdit(SoftTextEdit.Kind.LINE_BREAK)))
        assertEquals("insertCompositionText" to "가", BakeTextInputLogic.inputEventMapping(SoftTextEdit(SoftTextEdit.Kind.COMPOSITION, "가")))

        assertEquals(BakeInputBorderVisualMode.NONE, BakeTextInputLogic.resolveBorderVisualMode(0, 0f, 0, 0))
        assertEquals(
            BakeInputBorderVisualMode.GRADIENT_DRAWABLE,
            BakeTextInputLogic.resolveBorderVisualMode(0xFFFFFFFF.toInt(), 1f, 0xFF000000.toInt(), 0),
        )
        // padding-box (bit 8) + non-zero sides (bits 4..7)
        assertEquals(
            BakeInputBorderVisualMode.BOX_DRAWABLE,
            BakeTextInputLogic.resolveBorderVisualMode(0xFFFFFFFF.toInt(), 2f, 0xFF000000.toInt(), 0x1F0),
        )
        // ring (bit 9)
        assertEquals(
            BakeInputBorderVisualMode.BOX_DRAWABLE,
            BakeTextInputLogic.resolveBorderVisualMode(0, 2f, 0xFF0000FF.toInt(), 0x200),
        )
    }

    @Test
    fun theScrollStaysInsideTheText() {
        assertEquals(40, BakeTextInputLogic.keepScroll(40, start = 0, end = 200, view = 50))
        assertEquals(150, BakeTextInputLogic.keepScroll(180, start = 0, end = 200, view = 50))
        assertEquals(20, BakeTextInputLogic.keepScroll(5, start = 20, end = 200, view = 50))
        assertEquals(0, BakeTextInputLogic.keepScroll(40, start = 0, end = 30, view = 50))
    }

    @Test
    fun revealScrollMovesOnlyAsFarAsNeeded() {
        assertEquals(30, BakeTextInputLogic.revealScroll(scroll = 30, top = 40, bottom = 60, view = 50))
        assertEquals(20, BakeTextInputLogic.revealScroll(scroll = 30, top = 20, bottom = 40, view = 50))
        assertEquals(50, BakeTextInputLogic.revealScroll(scroll = 30, top = 80, bottom = 100, view = 50))
        assertEquals(20, BakeTextInputLogic.revealScroll(scroll = 0, top = 20, bottom = 90, view = 50))
        assertEquals(20, BakeTextInputLogic.revealScroll(scroll = 60, top = 20, bottom = 90, view = 50))
    }

    @Test
    fun aLineHasHalfOfItsSpaceAboveTheTextAndTheOddPixelBelow() {
        assertEquals(3 to 3, BakeTextInputLogic.halfLeading(20, 14))
        assertEquals(2 to 3, BakeTextInputLogic.halfLeading(19, 14))
        assertEquals(0 to 0, BakeTextInputLogic.halfLeading(14, 14))
        assertEquals(-2 to -1, BakeTextInputLogic.halfLeading(11, 14))
    }
}
