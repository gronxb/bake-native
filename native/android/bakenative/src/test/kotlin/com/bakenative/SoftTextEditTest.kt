package com.bakenative

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.os.Looper
import android.text.InputType
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlertDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SoftTextEditTest {
    private fun appContext(): Context = RuntimeEnvironment.getApplication()

    private fun mapStr(obj: Map<*, *>, key: String): String = obj[key]?.toString() ?: ""
    private fun mapInt(obj: Map<*, *>, key: String): Int = (obj[key] as? Number)?.toInt() ?: 0
    private fun mapBool(obj: Map<*, *>, key: String): Boolean = obj[key] as? Boolean ?: false

    @Test
    fun committedTextAndImeDeletionDoNotPretendToBePhysicalKeys() {
        val insert = SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "a")
        val surrounding = SoftTextEdit(SoftTextEdit.Kind.DELETE_BACKWARD)
        val del = surrounding.copy(keyEventCode = KeyEvent.KEYCODE_DEL)
        val composing = SoftTextEdit(SoftTextEdit.Kind.COMPOSITION)
        assertEquals("a", insert.data)
        for (edit in listOf(insert, surrounding)) {
            assertEquals("Unidentified", edit.key)
            assertEquals("", edit.code)
            assertEquals(229, edit.keyCode)
        }
        assertEquals("Backspace", del.key)
        assertEquals("Backspace", del.code)
        assertEquals(8, del.keyCode)
        assertEquals("Process", composing.key)
        assertEquals(229, composing.keyCode)

        val digit3 = domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "3", KeyEvent.KEYCODE_3))
        assertEquals(DomKeyInfo("3", "Digit3", 51), digit3)
        val letterA = domKeyForEdit(SoftTextEdit(SoftTextEdit.Kind.INSERT_TEXT, "a", KeyEvent.KEYCODE_A))
        assertEquals(DomKeyInfo("a", "KeyA", 65), letterA)
    }

    @Test
    fun disablingSpellcheckSuppressesSuggestionsWithoutDiscardingTheAutocorrectTrait() {
        assertEquals(
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS,
            BakeTextInputTraitsHelper.correctionFlags(autoCorrect = true, spellCheck = false),
        )
        assertEquals(
            InputType.TYPE_TEXT_FLAG_AUTO_CORRECT,
            BakeTextInputTraitsHelper.correctionFlags(autoCorrect = true, spellCheck = true),
        )
        assertEquals(
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS,
            BakeTextInputTraitsHelper.correctionFlags(autoCorrect = false, spellCheck = null),
        )
    }

    @Test
    fun softKeyboardCommitPreventDefaultAndControlledUpdate() {
        val field = BakeTextInput(appContext())
        val trace = ArrayList<String>()
        var blockMode: String? = null
        field.setSoftEditDispatcher { type, _, extra ->
            val obj = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            when (type) {
                "keydown" -> {
                    trace.add("D:${mapStr(obj, "key")}:${mapStr(obj, "code")}:${mapInt(obj, "keyCode")}")
                    if (blockMode == "key") return@setSoftEditDispatcher 3
                    if (blockMode == "set") {
                        blockMode = null
                        field.applyControlValue("2", false)
                        return@setSoftEditDispatcher 3
                    }
                    1
                }
                "beforeinput" -> {
                    val data = obj["data"]?.toString() ?: "null"
                    trace.add("B:${mapStr(obj, "inputType")}:$data")
                    if (blockMode == "edit") return@setSoftEditDispatcher 3
                    1
                }
                "input" -> {
                    val data = obj["data"]?.toString() ?: "null"
                    trace.add("I:${mapStr(obj, "inputType")}:$data")
                    1
                }
                "keyup" -> {
                    trace.add("U:${mapStr(obj, "key")}")
                    1
                }
                "compositionstart" -> {
                    trace.add("CS")
                    1
                }
                "compositionupdate" -> {
                    trace.add("C:${mapStr(obj, "data")}")
                    1
                }
                "compositionend" -> {
                    trace.add("E:${mapStr(obj, "data")}")
                    1
                }
                else -> 0
            }
        }

        val ic = field.onCreateInputConnection(EditorInfo())!!

        // Empty backspace: keydown -> beforeinput(deleteContentBackward, null) -> keyup (no input)
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL))
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL))
        assertEquals(
            listOf("D:Backspace:Backspace:8", "B:deleteContentBackward:null", "U:Backspace"),
            trace,
        )
        assertEquals("", field.text.toString())

        // Normal commitText("a", 1)
        trace.clear()
        ic.commitText("a", 1)
        assertEquals(
            listOf("D:Unidentified::229", "B:insertText:a", "I:insertText:a", "U:Unidentified"),
            trace,
        )
        assertEquals("a", field.text.toString())

        // Block keydown: text stays "a", no beforeinput or input
        trace.clear()
        blockMode = "key"
        ic.deleteSurroundingText(1, 0)
        assertEquals(listOf("D:Unidentified::229", "U:Unidentified"), trace)
        assertEquals("a", field.text.toString())

        // Block beforeinput: text stays "a", no input
        trace.clear()
        blockMode = "edit"
        ic.deleteSurroundingText(1, 0)
        assertEquals(listOf("D:Unidentified::229", "B:deleteContentBackward:null", "U:Unidentified"), trace)
        assertEquals("a", field.text.toString())

        // Controlled replacement during keydown + next printable KeyEvent (Gboard 14 KEYCODE_3)
        trace.clear()
        blockMode = "set"
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL))
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL))
        assertEquals(listOf("D:Backspace:Backspace:8", "U:Backspace"), trace)
        assertEquals("2", field.text.toString())

        trace.clear()
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_3))
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_3))
        assertEquals(listOf("D:3:Digit3:51", "B:insertText:3", "I:insertText:3", "U:3"), trace)
        assertEquals("23", field.text.toString())
    }

    @Test
    fun softKeyboardCompositionAndFinishComposingText() {
        val field = BakeTextInput(appContext())
        val trace = ArrayList<String>()
        field.setSoftEditDispatcher { type, _, extra ->
            val obj = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            when (type) {
                "keydown" -> trace.add("D:${mapStr(obj, "key")}:${mapInt(obj, "keyCode")}:${mapBool(obj, "isComposing")}")
                "compositionstart" -> trace.add("CS")
                "compositionupdate" -> trace.add("C:${mapStr(obj, "data")}")
                "beforeinput" -> trace.add(
                    "B:${mapStr(obj, "inputType")}:${mapStr(obj, "data")}:${mapBool(obj, "cancelable")}",
                )
                "input" -> trace.add("I:${mapStr(obj, "inputType")}:${mapStr(obj, "data")}:${mapBool(obj, "isComposing")}")
                "keyup" -> trace.add("U:${mapStr(obj, "key")}:${mapBool(obj, "isComposing")}")
                "compositionend" -> trace.add("E:${mapStr(obj, "data")}")
            }
            1
        }
        val ic = field.onCreateInputConnection(EditorInfo())!!
        ic.setComposingText("a", 1)
        ic.finishComposingText()
        assertEquals(
            listOf(
                "D:Process:229:true",
                "CS",
                "C:a",
                "B:insertCompositionText:a:false",
                "I:insertCompositionText:a:true",
                "U:Process:true",
                "E:a",
            ),
            trace,
        )
        assertEquals("a", field.text.toString())
    }

    @Test
    fun textareaLineBreakAndSingleLineSendAction() {
        val area = BakeTextArea(appContext())
        val areaTrace = ArrayList<String>()
        area.setSoftEditDispatcher { type, _, extra ->
            val obj = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            val data = obj["data"]?.toString() ?: "null"
            when (type) {
                "keydown" -> areaTrace.add("D:${mapStr(obj, "key")}:${mapInt(obj, "keyCode")}")
                "beforeinput" -> areaTrace.add("B:${mapStr(obj, "inputType")}:$data")
                "input" -> areaTrace.add("I:${mapStr(obj, "inputType")}:$data")
                "keyup" -> areaTrace.add("U:${mapStr(obj, "key")}")
            }
            1
        }
        val areaIc = area.onCreateInputConnection(EditorInfo())!!
        areaIc.commitText("\n", 1)
        assertEquals(
            listOf("D:Enter:13", "B:insertLineBreak:null", "I:insertLineBreak:null", "U:Enter"),
            areaTrace,
        )
        assertEquals("\n", area.text.toString())

        val input = BakeTextInput(appContext())
        val inputTrace = ArrayList<String>()
        input.setSoftEditDispatcher { type, _, extra ->
            val obj = extra as? Map<*, *> ?: emptyMap<String, Any?>()
            if (type == "keydown") inputTrace.add("D:${mapStr(obj, "key")}")
            if (type == "beforeinput") inputTrace.add("B")
            if (type == "keyup") inputTrace.add("U:${mapStr(obj, "key")}")
            1
        }
        input.setSubmitHandler { inputTrace.add("SUBMIT:$it") }
        val inputIc = input.onCreateInputConnection(EditorInfo())!!
        inputIc.performEditorAction(EditorInfo.IME_ACTION_SEND)
        assertEquals(listOf("D:Enter", "SUBMIT:", "U:Enter"), inputTrace)
    }

    /** The return key ends editing in a single-line field, as the iOS field's does
     *  (resignFirstResponder): the field blurs after submit and no other field takes the focus, so
     *  the keyboard closes. Send, Go and Search, which Android's TextView leaves open, too. */
    @Test
    fun singleLineSubmitBlursTheFieldAndLeavesFocusNowhere() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val page = FrameLayout(activity)
        val first = BakeTextInput(activity)
        val field = BakeTextInput(activity)
        val notes = BakeTextInput(activity, multiline = true)
        for (v in listOf(first, field, notes)) page.addView(v)
        activity.setContentView(page)
        first.isFocusableInTouchMode = true

        for (action in listOf(EditorInfo.IME_ACTION_SEND, EditorInfo.IME_ACTION_GO, EditorInfo.IME_ACTION_DONE)) {
            val trace = ArrayList<String>()
            field.setSubmitHandler { trace.add("submit:$it:${field.hasFocus()}") }
            field.setText("Ada")
            assertTrue(field.requestFocus())
            field.onCreateInputConnection(EditorInfo())!!.performEditorAction(action)
            assertEquals("action $action", listOf("submit:Ada:true"), trace)
            assertFalse("action $action: the field blurs", field.hasFocus())
            assertEquals("action $action: no field takes the focus", null, page.findFocus())
        }

        // The hardware Enter key submits the same way.
        assertTrue(field.requestFocus())
        field.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
        field.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
        assertFalse(field.hasFocus())

        // A submit handler that moves focus on keeps it there.
        field.setSubmitHandler { first.requestFocus() }
        assertTrue(field.requestFocus())
        field.onCreateInputConnection(EditorInfo())!!.performEditorAction(EditorInfo.IME_ACTION_SEND)
        assertTrue(first.hasFocus())

        // A multi-line field's return key is a line break: it keeps the focus.
        assertTrue(notes.requestFocus())
        notes.onCreateInputConnection(EditorInfo())!!.commitText("\n", 1)
        assertTrue(notes.hasFocus())
    }

    @Test
    fun keyboardTraitsApplyCorrectly() {
        val field = BakeTextInput(appContext())
        field.applyPayload(
            """{"inputMode":"email","enterKeyHint":"send","autoCapitalize":"none","autoCorrect":"off","spellCheck":false,"autoComplete":"email"}""",
        )
        assertTrue((field.inputType and InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_TEXT)
        assertTrue((field.inputType and InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        assertTrue((field.inputType and InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS) != 0)
        assertEquals(0, field.inputType and InputType.TYPE_TEXT_FLAG_CAP_SENTENCES)
        assertEquals(EditorInfo.IME_ACTION_SEND, field.imeOptions)
        assertTrue(field.showSoftInputOnFocus)
        assertEquals(listOf(View.AUTOFILL_HINT_EMAIL_ADDRESS), field.autofillHints?.toList())

        field.applyPayload("""{"inputMode":"none","enterKeyHint":"previous"}""")
        assertFalse(field.showSoftInputOnFocus)
        assertEquals(EditorInfo.IME_ACTION_PREVIOUS, field.imeOptions)

        field.applyPayload("""{"inputMode":"text","enterKeyHint":"enter"}""")
        assertTrue(field.showSoftInputOnFocus)
        assertEquals(EditorInfo.IME_ACTION_UNSPECIFIED, field.imeOptions)
    }

    @Test
    fun dialogsWithoutActivityReturnUnavailableError() {
        val host = BakeViewHost(
            context = appContext(),
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val expected = "E_UNAVAILABLE: no Activity to present dialog"
        for ((idx, call) in listOf(
            "alert" to listOf<Any?>("Hi"),
            "confirm" to listOf<Any?>("Sure?"),
            "prompt" to listOf<Any?>("Name?", "Ada"),
        ).withIndex()) {
            val res = host.invokeModuleWithReqId(idx + 1, "BakeDialogs", call.first, call.second)
            assertEquals(-1, res[0])
            assertEquals(expected, res[1])
            val thrown = runCatching { host.invokeModule("BakeDialogs", call.first, call.second) }.exceptionOrNull()
            assertEquals(expected, thrown?.message)
        }
    }

    @Test
    fun promptDialogPresentsEditTextAndSettlesOkAndCancel() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val settled = ArrayList<Triple<Long, Boolean, Any?>>()
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        ).apply {
            rootViewProvider = { activity.window.decorView }
            onSettlePromise = { id, ok, value -> settled.add(Triple(id, ok, value)) }
        }

        // OK settles with edited text directly (no JSON quoting)
        assertEquals(2, host.invokeModuleWithReqId(10, "BakeDialogs", "prompt", listOf("Your name?", "Ada"))[0])
        shadowOf(Looper.getMainLooper()).idle()
        val okDialog = ShadowAlertDialog.getLatestAlertDialog()
        assertNotNull(okDialog)
        val container = shadowOf(okDialog).view as FrameLayout
        val editText = container.getChildAt(0) as EditText
        assertEquals("Ada", editText.text.toString())
        assertEquals("prompt input", editText.contentDescription)
        editText.setText("Grace")
        okDialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(Triple(10L, true, "Grace")), settled)

        // Cancel settles with null once
        settled.clear()
        assertEquals(2, host.invokeModuleWithReqId(11, "BakeDialogs", "prompt", listOf("Code?", "123"))[0])
        shadowOf(Looper.getMainLooper()).idle()
        val cancelDialog = ShadowAlertDialog.getLatestAlertDialog()
        assertNotNull(cancelDialog)
        cancelDialog.getButton(AlertDialog.BUTTON_NEGATIVE).performClick()
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(Triple(11L, true, null)), settled)
    }

    @Test
    fun visibilityDedupeAndPreHermesEventQueue() {
        val queue = BakeHostEventQueue()
        val tracker = BakeVisibilityTracker()
        val sent = ArrayList<Pair<String, Any?>>()

        fun emit(state: String) {
            tracker.transition(state) { next ->
                queue.enqueue("__bakeVisibility", next)
            }
        }

        // Initial state is "visible", so duplicate "visible" is ignored
        emit("visible")
        assertEquals(0, queue.size)

        // Backgrounding queues "hidden"; repeated "hidden" is deduplicated
        emit("hidden")
        emit("hidden")
        assertEquals(1, queue.size)

        // Returning to foreground queues "visible"
        emit("visible")
        emit("visible")
        assertEquals(2, queue.size)

        // Draining replays in order and empties the queue
        sent.addAll(queue.drain())
        assertEquals(
            listOf<Pair<String, Any?>>(
                "__bakeVisibility" to "hidden",
                "__bakeVisibility" to "visible",
            ),
            sent,
        )
        assertEquals(0, queue.size)
    }

    @Test
    fun modalViewDoesNotLightDismissOnBackdropTapByDefault() {
        val modal = BakeModalView(appContext())
        var dismissed = false
        modal.setDismissHandler { dismissed = true }
        modal.applyFrame(0, 0, 400, 800)

        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 10f, 10f, 0)
        val up = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_UP, 10f, 10f, 0)
        modal.onTouchEvent(down)
        modal.onTouchEvent(up)
        down.recycle()
        up.recycle()
        assertFalse(dismissed)
    }
}
