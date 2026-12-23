package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.view.FocusFinder
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.RadioButton
import android.widget.Spinner
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeControlAndImeTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun host() = BakeViewHost(
        context = context,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Test
    fun nativeFocusEchoDoesNotQueueAnotherKeyboardShow() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val field = BakeTextInput(activity)
        activity.setContentView(field)
        val main = shadowOf(Looper.getMainLooper())
        val ime = shadowOf(context.getSystemService(InputMethodManager::class.java))
        assertTrue(field.requestFocus())
        main.idle()
        assertFalse(ime.isSoftInputVisible)
        host().setFocus(field, true)
        main.idle()
        assertFalse(ime.isSoftInputVisible)
    }

    @Test
    fun removingFocusedFieldOrHidingItsAncestorClosesIme() {
        for (ancestor in listOf(false, true)) {
            val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
            val page = FrameLayout(activity).apply { isFocusableInTouchMode = true }
            val group = BakeView(activity)
            val edit = BakeTextInput(activity)
            activity.setContentView(page)
            page.addView(group)
            group.addView(edit)
            val host = host()
            val ime = shadowOf(context.getSystemService(InputMethodManager::class.java))
            val main = shadowOf(Looper.getMainLooper())
            host.setFocus(edit, true)
            main.idle()
            assertTrue(ime.isSoftInputVisible)
            host.batchRegistry.commit {
                if (ancestor) host.removeChild(page, group) else host.removeChild(group, edit)
            }
            main.idle()
            assertFalse(edit.isFocused)
            assertFalse(ime.isSoftInputVisible)
        }
    }

    @Test
    @Config(sdk = [29, 34])
    fun everyAncestorKnowsWhereTheFocusIsAfterAMove() {
        // The focus is some levels down in the row: in our field, or in a native view of the app.
        for (native in listOf(false, true)) {
            val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
            val page = BakeScroll(activity)
            val groups = List(2) { BakePaintGroup(activity) }
            val row = BakePaintGroup(activity)
            val inner = if (native) android.widget.FrameLayout(activity) else BakePaintGroup(activity)
            val field: EditText = if (native) EditText(activity) else BakeTextInput(activity)
            val (before, after) = List(2) { BakeTextInput(activity) }
            activity.setContentView(page)
            listOf(groups[0], before, groups[1], after).forEach(page::addView)
            groups[0].addView(row)
            row.addView(inner)
            inner.addView(field)
            val host = host()
            val main = shadowOf(Looper.getMainLooper())
            main.idle()
            // The tab order follows the places on the screen, so each one gets its own.
            listOf(groups[0], before, groups[1], after).forEachIndexed { i, view -> view.layout(0, i * 80, 400, i * 80 + 80) }
            listOf(row, inner, field).forEach { it.layout(0, 0, 400, 80) }
            assertTrue(field.requestFocus())
            val root = page.rootView
            fun next(view: View) = FocusFinder.getInstance().findNextFocus(root as android.view.ViewGroup, view, View.FOCUS_FORWARD)
            assertSame(before, next(field))

            host.batchRegistry.commit { host.insertChild(groups[1], row, 0) }
            assertNull(groups[0].findFocus())
            assertFalse(groups[0].hasFocus())
            for (view in listOf(root, page, groups[1], row, inner)) {
                assertTrue(view.hasFocus())
                assertSame(field, view.findFocus())
            }
            assertSame(after, next(field))
            assertSame(field, next(before))

            host.batchRegistry.commit { host.removeChild(page, groups[0]) }
            assertSame(field, root.findFocus())
            assertTrue(before.requestFocus())
            assertFalse(field.isFocused)
            for (view in listOf(groups[1], row, inner)) assertNull(view.findFocus())
            assertSame(before, root.findFocus())

            assertTrue(field.requestFocus())
            // A field that can no longer have the focus clears it, and no other field may take it.
            listOf(before, after, field).forEach { it.isFocusable = false }
            for (view in listOf(groups[1], row, inner, field)) {
                assertNull(view.findFocus())
                assertFalse(view.hasFocus())
            }
        }
    }

    @Test
    @Config(sdk = [29, 34])
    fun aMovedFieldKeepsFocusSelectionAndKeyboardWithoutEvents() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val page = BakeScroll(activity)
        val groups = List(2) { BakePaintGroup(activity) }
        val row = BakePaintGroup(activity)
        val field = BakeTextInput(activity)
        activity.setContentView(page)
        groups.forEach(page::addView)
        groups[0].addView(row)
        groups[0].addView(BakePaintGroup(activity))
        // Android gives the focus to the first other field when a focused view leaves the window.
        val other = BakeTextInput(activity)
        page.addView(other, 0)
        row.addView(field)
        field.setText("typed")
        val host = host()
        val ime = shadowOf(context.getSystemService(InputMethodManager::class.java))
        val main = shadowOf(Looper.getMainLooper())
        // A view without a size cannot take the focus, and then the test would prove nothing.
        main.idle()
        other.applyFrame(0, 0, 400, 80)
        assertTrue(other.requestFocus())
        host.setFocus(field, true)
        main.idle()
        field.setSelection(1, 3)
        val events = mutableListOf<String>()
        field.setFocusHandlers({ events += "focus" }, { events += "blur" })
        other.setFocusHandlers({ events += "other focus" }, { events += "other blur" })
        fun check(parent: android.view.ViewGroup, index: Int) {
            main.idle()
            assertSame(row, parent.getChildAt(index))
            assertTrue(field.isFocused)
            assertSame(field, page.rootView.findFocus())
            assertEquals(1 to 3, field.selectionStart to field.selectionEnd)
            assertTrue(ime.isSoftInputVisible)
            assertEquals(emptyList<String>(), events)
        }

        host.batchRegistry.commit { host.insertChild(groups[0], row, 1) }
        check(groups[0], 1)
        // The calls of the core for another parent: `keyed_move.rs`. The first one is past the end.
        host.batchRegistry.commit {
            host.insertChild(groups[1], row, Int.MAX_VALUE)
            host.insertChild(groups[1], row, 0)
        }
        check(groups[1], 0)
        repeat(3) { i ->
            host.batchRegistry.commit { host.insertChild(groups[i % 2], row, Int.MAX_VALUE) }
            check(groups[i % 2], groups[i % 2].childCount - 1)
        }
        // The old parent goes in the same commit.
        host.batchRegistry.commit {
            host.insertChild(page, row, Int.MAX_VALUE)
            host.removeChild(page, groups[0])
            host.insertChild(groups[1], row, 0)
        }
        check(groups[1], 0)
        // A new parent is in the window before the row goes into it.
        val wrapper = BakePaintGroup(activity)
        host.batchRegistry.commit {
            host.insertChild(page, row, Int.MAX_VALUE)
            host.insertChild(page, wrapper, 2)
            host.insertChild(wrapper, row, 0)
        }
        check(wrapper, 0)
        // A Korean syllable that is being composed goes on in the moved field.
        val input = checkNotNull(field.onCreateInputConnection(EditorInfo()))
        field.setSelection(field.length())
        input.setComposingText("\uD558", 1)
        host.batchRegistry.commit { host.insertChild(groups[1], row, 0) }
        main.idle()
        assertEquals(5 to 6, BaseInputConnection.getComposingSpanStart(field.text) to BaseInputConnection.getComposingSpanEnd(field.text))
        input.setComposingText("\uD55C", 1)
        assertEquals("typed\uD55C", field.text.toString())
        assertEquals(emptyList<String>(), events)
        host.batchRegistry.commit { host.insertChild(wrapper, row, 0) }

        // Only for the removal: the page takes the focus, not the other field.
        page.isFocusableInTouchMode = true
        host.batchRegistry.commit { host.removeChild(wrapper, row) }
        main.idle()
        assertEquals(listOf("blur"), events)
        assertFalse(ime.isSoftInputVisible)
    }

    @Test
    fun keyboardFrameOverridesAnInFlightFieldScroll() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        scroll.addView(content)
        activity.setContentView(scroll)
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        scroll.applyFrame(0, 0, 400, 600)
        content.applyFrame(0, 0, 400, 1400)
        val density = context.resources.displayMetrics.density
        scroll.scrollToDp(0f, 300f / density, animated = true)
        main.idleFor(Duration.ofMillis(300))
        assertEquals(300, scroll.scrollY)
        scroll.scrollToDp(0f, 450f / density, animated = true)
        scroll.scrollToDp(0f, 360f / density, animated = false)
        main.idleFor(Duration.ofMillis(300))
        assertEquals(360, scroll.scrollY)
    }

    @Test
    fun movingBetweenFieldsDoesNotHideTheImeBeforeTheNextRequest() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val zip = EditText(activity)
        val notes = EditText(activity)
        activity.setContentView(FrameLayout(activity).apply {
            isFocusableInTouchMode = true
            addView(zip)
            addView(notes)
        })
        val host = host()
        val ime = shadowOf(context.getSystemService(InputMethodManager::class.java))
        val main = shadowOf(Looper.getMainLooper())
        host.setFocus(zip, true)
        main.idle()
        assertTrue(ime.isSoftInputVisible)
        host.setFocus(zip, false)
        host.setFocus(notes, true)
        assertTrue(ime.isSoftInputVisible)
        main.idle()
        assertTrue(notes.isFocused)
        host.setFocus(notes, false)
        main.idle()
        assertEquals(false, ime.isSoftInputVisible)
    }

    @Test
    fun platformSelectRendersSelectedLabelCompactlyWhenClosed() {
        val host = host()
        val view = host.createView(8) as BakeControlView
        view.applyFrame(0, 0, 180, 36)
        host.setCustomPayload(
            view,
            4,
            """{"options":[{"value":"a","label":"Apple"},{"value":"b","label":"Banana"}],"value":"b"}""",
        )
        val spinner = (0 until view.childCount).map { view.getChildAt(it) }.filterIsInstance<Spinner>().single()
        assertEquals(1, spinner.selectedItemPosition)
        val itemView = spinner.adapter.getView(1, null, spinner) as? TextView
        assertNotNull(itemView)
        assertEquals("Banana", itemView!!.text.toString())
        assertEquals(0, itemView.paddingTop)
        assertEquals(0, itemView.paddingBottom)
        assertTrue(itemView.isSingleLine)
    }

    @Test
    fun platformSelectDeliversPickerChangesWithoutANewCssFrame() {
        val host = host()
        val view = host.createView(8) as BakeControlView
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        activity.setContentView(view)
        view.applyFrame(0, 0, 180, 36)
        host.setCustomPayload(
            view,
            4,
            """{"options":[{"value":"todo","label":"Todo"},{"value":"done","label":"Done"}],"value":"todo"}""",
        )
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        val spinner = view.getChildAt(0) as Spinner
        val changes = mutableListOf<String>()
        view.setSelectHandler { _, value -> changes.add(value) }

        // The picker calls the single-argument overload. The CSS box stays the same size.
        spinner.setSelection(1)
        assertEquals("Done", (spinner.selectedView as TextView).text.toString())
        main.idle()
        spinner.setSelection(0)
        assertEquals("Todo", (spinner.selectedView as TextView).text.toString())
        main.idle()
        assertEquals(listOf("done", "todo"), changes)
    }

    @Test
    fun aButtonThePageFocusedKeepsItsTapsOnceItLosesFocus() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val cancel = BakeView(activity)
        val field = EditText(activity)
        activity.setContentView(FrameLayout(activity).apply {
            addView(cancel, FrameLayout.LayoutParams(100, 40))
            addView(field, FrameLayout.LayoutParams(100, 40))
        })
        val host = host()
        shadowOf(Looper.getMainLooper()).idle()

        // element.focus() on a button: it takes focus, and keeps its taps while it holds it.
        host.setFocus(cancel, true)
        assertTrue(cancel.isFocused)
        assertTrue(cancel.isFocusableInTouchMode)
        // Focus goes elsewhere without the page asking: a tap on the button is a click again,
        // not one Android spends on giving it focus (a view not focusable in touch mode).
        field.requestFocus()
        assertEquals(false, cancel.isFocused)
        assertEquals(false, cancel.isFocusableInTouchMode)
        // A focused button moved to another parent (a modal is hoisted into its dialog's window)
        // loses focus on the way, and its taps with it.
        val page = cancel.parent as FrameLayout
        host.setFocus(cancel, true)
        assertTrue(cancel.isFocused)
        page.removeView(cancel)
        page.addView(cancel, FrameLayout.LayoutParams(100, 40))
        assertEquals(false, cancel.isFocused)
        assertEquals(false, cancel.isFocusableInTouchMode)
        // A text field stays focusable in touch mode: a tap on it is how it takes focus.
        host.setFocus(field, true)
        cancel.requestFocus()
        assertTrue(field.isFocusableInTouchMode)
    }

    @Test
    fun aTransparentSelectStaysVisibleToAccessibilityAndDrawsNothing() {
        val host = host()
        val view = host.createView(8) as BakeControlView
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        activity.setContentView(FrameLayout(activity).apply { addView(view, FrameLayout.LayoutParams(180, 36)) })
        view.applyFrame(0, 0, 180, 36)
        host.setCustomPayload(view, 4, """{"options":[{"value":"a","label":"Apple"}],"value":"a"}""")
        shadowOf(Looper.getMainLooper()).idle()
        val spinner = view.getChildAt(0) as Spinner

        // CSS `opacity: 0`, as a <select> laid over a drawn field has: Chromium keeps it in the
        // accessibility tree, and Android keeps only a view above alpha 0 there.
        view.applyVisual(0xFF0000FF.toInt(), 0f, 0f, 0f, 0f, 0f, 0, 0f, false, 0f, 0, 0)
        assertEquals(1f, view.alpha)
        assertTrue(view.drawsNothing)
        assertTrue(spinner.isShown && spinner.alpha > 0f && view.alpha > 0f)
        val bitmap = android.graphics.Bitmap.createBitmap(180, 36, android.graphics.Bitmap.Config.ARGB_8888)
        view.draw(android.graphics.Canvas(bitmap))
        assertEquals(0, (0 until 180).count { bitmap.getPixel(it, 18) != 0 })

        // Visible again at any other opacity, with the alpha it asks for.
        view.applyVisual(0, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, false, 0f, 0, 0)
        assertEquals(0.5f, view.alpha)
        assertEquals(false, view.drawsNothing)
        assertEquals(true, BakeControlView.drawsNothingAt(0f))
        assertEquals(false, BakeControlView.drawsNothingAt(0.01f))
    }

    @Test
    fun checkboxAndRadioFitWithinCompactCssBoxWithoutRightHalfClipping() {
        val host = host()
        val cbView = host.createView(8) as BakeControlView
        cbView.applyFrame(0, 0, 18, 18)
        host.setControl(cbView, BakeControlView.KIND_CHECKBOX, "", true, false, 0.0)
        val cb = (0 until cbView.childCount).map { cbView.getChildAt(it) }.filterIsInstance<CheckBox>().single()
        assertEquals(0, cb.minimumWidth)
        assertEquals(0, cb.minimumHeight)
        assertTrue("scaled width must fit inside 18px box", cb.width * cb.scaleX <= 18.01f)
        assertTrue("scaled height must fit inside 18px box", cb.height * cb.scaleY <= 18.01f)

        val rbView = host.createView(8) as BakeControlView
        rbView.applyFrame(0, 0, 18, 18)
        host.setControl(rbView, BakeControlView.KIND_RADIO, "", true, false, 0.0)
        val rb = (0 until rbView.childCount).map { rbView.getChildAt(it) }.filterIsInstance<RadioButton>().single()
        assertEquals(0, rb.minimumWidth)
        assertEquals(0, rb.minimumHeight)
        assertTrue("scaled width must fit inside 18px box", rb.width * rb.scaleX <= 18.01f)
        assertTrue("scaled height must fit inside 18px box", rb.height * rb.scaleY <= 18.01f)
    }

    @Test
    fun syncModuleMethodAnswersNullWithUnitInsteadOfFallingThroughToAsync() {
        val host = host()
        var asyncCalls = 0
        host.registerModule("Linking") { method, _ ->
            when (method) {
                "getInitialURLSync" -> Unit
                "version" -> "1"
                else -> null
            }
        }
        host.registerAsyncModule("Linking") { _, _, resolve, _ ->
            asyncCalls++
            resolve(null)
        }
        // A sync method whose value is null answers null at once, never a pending promise.
        assertEquals(null, host.invokeModule("Linking", "getInitialURLSync"))
        assertEquals(0, asyncCalls)
        assertEquals("1", host.invokeModule("Linking", "version"))
        // Calibration: null from the sync handler hands an async method to the async handler.
        host.invokeModule("Linking", "getInitialURL")
        assertEquals(1, asyncCalls)
    }

    @Test
    fun imeInsetsDuringAnAnimationLeaveTheSettledEventToTheAnimation() {
        val gate = ImeInsetsGate()
        // No animation (an IME without one, or API < 30 paths): the insets change is the event.
        assertTrue(gate.reportsChange(0, 840))
        assertEquals(false, gate.reportsChange(840, 840))
        // adjustResize hands over the end-state insets after onPrepare, before onStart: one show,
        // reported by the animation's onEnd, never also by the insets (the duplicate start/end pair).
        gate.prepare()
        assertEquals(false, gate.reportsChange(0, 840))
        gate.end()
        assertTrue(gate.reportsChange(840, 0))
        gate.prepare()
        assertEquals(false, gate.reportsChange(840, 0))
        gate.end()
    }

    @Test
    fun keyboardModuleRoutesDismissHeightAndVisibility() {
        val host = host()
        val calls = mutableListOf<Pair<String, List<Any?>>>()
        host.onKeyboardCommand = { method, args ->
            calls.add(method to args)
            when (method) {
                "isVisible" -> true
                "getHeight" -> 312.5
                "dismiss" -> true
                else -> null
            }
        }
        assertEquals(true, host.invokeModule("Keyboard", "isVisible"))
        assertEquals(312.5, host.invokeModule("Keyboard", "getHeight"))
        assertEquals(true, host.invokeModule("Keyboard", "dismiss"))
        assertEquals(
            listOf(
                "isVisible" to emptyList<Any?>(),
                "getHeight" to emptyList<Any?>(),
                "dismiss" to emptyList<Any?>(),
            ),
            calls,
        )
    }

    @Test
    fun aPageOpenedAfterKeyInputFocusesNoTextField() {
        // Out of touch mode a new window gives its focus to its default view: the root (the
        // page's body), not the first text field, so no keyboard opens on a page that focused nothing.
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.isFocusable)
        shadowOf(Looper.getMainLooper()).idle()
        // Key input left touch mode (the window's attach info; Robolectric cannot send key input).
        val attachInfo = View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(root)
        attachInfo.javaClass.getDeclaredField("mInTouchMode").apply { isAccessible = true }.setBoolean(attachInfo, false)
        assertFalse(root.isInTouchMode)
        root.rootView.restoreDefaultFocus()
        assertTrue(root.isFocused)
        assertFalse(field.isFocused)
        assertFalse(root.isFocusableInTouchMode)
    }

    @Test
    fun escapeDismissesSoftKeyboardOnlyWhenFocusedEditTextHasVisibleIme() {
        assertTrue(
            shouldDismissSoftKeyboardOnEscape(
                keyCode = KeyEvent.KEYCODE_ESCAPE,
                action = KeyEvent.ACTION_UP,
                isCanceled = false,
                hasFocusedEditText = true,
                imeVisible = true,
            ),
        )
        assertFalse(
            shouldDismissSoftKeyboardOnEscape(
                keyCode = KeyEvent.KEYCODE_ESCAPE,
                action = KeyEvent.ACTION_DOWN,
                isCanceled = false,
                hasFocusedEditText = true,
                imeVisible = true,
            ),
        )
        assertFalse(
            shouldDismissSoftKeyboardOnEscape(
                keyCode = KeyEvent.KEYCODE_ESCAPE,
                action = KeyEvent.ACTION_UP,
                isCanceled = true,
                hasFocusedEditText = true,
                imeVisible = true,
            ),
        )
        assertFalse(
            shouldDismissSoftKeyboardOnEscape(
                keyCode = KeyEvent.KEYCODE_ESCAPE,
                action = KeyEvent.ACTION_UP,
                isCanceled = false,
                hasFocusedEditText = false,
                imeVisible = true,
            ),
        )
        assertFalse(
            shouldDismissSoftKeyboardOnEscape(
                keyCode = KeyEvent.KEYCODE_ESCAPE,
                action = KeyEvent.ACTION_UP,
                isCanceled = false,
                hasFocusedEditText = true,
                imeVisible = false,
            ),
        )
        assertFalse(
            shouldDismissSoftKeyboardOnEscape(
                keyCode = KeyEvent.KEYCODE_ENTER,
                action = KeyEvent.ACTION_UP,
                isCanceled = false,
                hasFocusedEditText = true,
                imeVisible = true,
            ),
        )
    }

    @Test
    fun dispatchKeyEventEscapeHidesSoftKeyboardForFocusedEditText() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        activity.setContentView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        root.layout(0, 0, 400, 800)
        field.layout(0, 0, 400, 80)
        assertTrue(field.requestFocus())

        val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.showSoftInput(field, 0)
        assertTrue(shadowOf(imm).isSoftInputVisible)

        val imeField = BakeNativeRootView::class.java.getDeclaredField("imeBottomInsetPx").apply { isAccessible = true }
        imeField.setInt(root, 700)

        assertTrue(root.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE)))
        assertFalse(shadowOf(imm).isSoftInputVisible)
    }

    @Test
    fun checkboxAndRadioFirePressBeforeChangeAndRespectPreventDefaultAndProgrammaticUpdates() {
        val events = mutableListOf<Triple<String, Double, Any?>>()
        var preventNextPress = false
        val host = BakeViewHost(
            context = context,
            onDispatchEvent = { _, type, payload, extra -> events.add(Triple(type, payload, extra)) },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        ).apply {
            onDispatchEventFlags = { _, type, payload, extra ->
                events.add(Triple(type, payload, extra))
                if (type == "press" && preventNextPress) 3 else 1
            }
        }

        // 1. Checkbox with ONLY HANDLER_PRESS fires press (with checked=true) and toggles without double-firing.
        val cbOnlyClick = host.createView(8) as BakeControlView
        cbOnlyClick.applyFrame(0, 0, 24, 24)
        host.setControl(cbOnlyClick, BakeControlView.KIND_CHECKBOX, "", false, false, 0.0)
        host.setHandlers(cbOnlyClick, 101L, HANDLER_PRESS)
        val cb1 = (0 until cbOnlyClick.childCount).map { cbOnlyClick.getChildAt(it) }.filterIsInstance<CheckBox>().single()
        cb1.performClick()
        assertEquals(listOf("press", "input", "change"), events.map { it.first })
        assertEquals(1.0, events[0].second, 0.0)
        assertTrue(cb1.isChecked)

        // 2. Programmatic checked update does NOT fire press, input, or change.
        events.clear()
        host.setControl(cbOnlyClick, BakeControlView.KIND_CHECKBOX, "", false, false, 0.0)
        assertTrue("programmatic checked update must emit no events", events.isEmpty())
        assertFalse(cb1.isChecked)

        // 3. Checkbox with BOTH HANDLER_PRESS and HANDLER_CHANGE fires press -> input -> change in order.
        host.setHandlers(cbOnlyClick, 101L, HANDLER_PRESS or HANDLER_CHANGE)
        cb1.performClick()
        assertEquals(listOf("press", "input", "change"), events.map { it.first })
        assertTrue(cb1.isChecked)

        // 4. preventDefault() in press reverts CheckBox.isChecked and suppresses input & change.
        events.clear()
        preventNextPress = true
        cb1.performClick()
        preventNextPress = false
        assertEquals(listOf("press"), events.map { it.first })
        assertTrue("preventDefault on click must revert checkbox back to checked", cb1.isChecked)

        // 5. Outer BakeControlView.performClick delegates once to inner CheckBox without double-firing.
        events.clear()
        cbOnlyClick.performClick()
        assertEquals(listOf("press", "input", "change"), events.map { it.first })
        assertFalse(cb1.isChecked)

        // 6. Radio with ONLY HANDLER_PRESS fires press -> input -> change when unchecked,
        //    and fires press ONLY when already checked.
        val radioView = host.createView(8) as BakeControlView
        radioView.applyFrame(0, 0, 24, 24)
        host.setControl(radioView, BakeControlView.KIND_RADIO, "", false, false, 0.0)
        host.setHandlers(radioView, 102L, HANDLER_PRESS)
        val rb = (0 until radioView.childCount).map { radioView.getChildAt(it) }.filterIsInstance<RadioButton>().single()
        events.clear()
        rb.performClick()
        assertEquals(listOf("press", "input", "change"), events.map { it.first })
        assertTrue(rb.isChecked)

        // Clicking an already-checked radio still fires press, but NOT input/change.
        events.clear()
        rb.performClick()
        assertEquals(listOf("press"), events.map { it.first })
        assertTrue(rb.isChecked)

        // 7. Disabled checkbox fires no events on performClick.
        host.setControl(cbOnlyClick, BakeControlView.KIND_CHECKBOX, "", false, true, 0.0)
        events.clear()
        cb1.performClick()
        cbOnlyClick.performClick()
        assertTrue("disabled checkbox must emit no events", events.isEmpty())

        // 8. AccessibilityNodeInfo.isChecked immediately reflects live CheckBox toggle without host.setControl.
        host.setControl(cbOnlyClick, BakeControlView.KIND_CHECKBOX, "", false, false, 0.0)
        // Flag bit 8 (hasChecked) marks the checkbox as checkable (unchecked).
        host.setA11y(cbOnlyClick, role = 7, headingLevel = 0, flags = 1 shl 8, label = "Click only checkbox", value = "", testId = "")
        @Suppress("DEPRECATION")
        val infoBefore = android.view.accessibility.AccessibilityNodeInfo.obtain()
        cbOnlyClick.onInitializeAccessibilityNodeInfo(infoBefore)
        assertTrue(infoBefore.isCheckable)
        @Suppress("DEPRECATION")
        assertFalse("initial a11y isChecked must be false", infoBefore.isChecked)

        cb1.performClick()
        @Suppress("DEPRECATION")
        val infoAfter = android.view.accessibility.AccessibilityNodeInfo.obtain()
        cbOnlyClick.onInitializeAccessibilityNodeInfo(infoAfter)
        assertTrue(infoAfter.isCheckable)
        @Suppress("DEPRECATION")
        assertTrue("a11y isChecked must reflect performClick immediately without host.setControl", infoAfter.isChecked)

        // 9. Synchronous host.setControl inside preventDefault press handler is not overwritten by revert.
        var syncApplyOnPress = false
        host.onDispatchEventFlags = { _, type, payload, extra ->
            events.add(Triple(type, payload, extra))
            if (type == "press" && syncApplyOnPress) {
                host.setControl(cbOnlyClick, BakeControlView.KIND_CHECKBOX, "", false, false, 0.0)
                3
            } else {
                1
            }
        }
        assertTrue(cb1.isChecked)
        syncApplyOnPress = true
        cb1.performClick()
        syncApplyOnPress = false
        assertFalse("synchronous setControl during preventDefault must win over revert", cb1.isChecked)
    }

    @Test
    fun hostScrollAndResizeRecomputeOverlapAndRealEndCoordinatesWhileKeyboardIsOpen() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val hostContainer = FrameLayout(activity)
        hostContainer.addView(root)
        activity.setContentView(hostContainer)
        shadowOf(Looper.getMainLooper()).idle()

        val decor = activity.window.decorView
        decor.layout(0, 0, 400, 844)
        hostContainer.layout(0, 0, 400, 844)
        // Embedded card initially sits at window y = 300..700 (overlap = 700 - 508 = 192).
        root.layout(16, 300, 374, 700)
        root.imeBottomInsetPx = 336

        data class Emitted(
            val state: String,
            val overlapPx: Int,
            val visible: Boolean,
            val screenX: Double,
            val screenY: Double,
            val frameW: Double,
            val frameH: Double,
        )
        val emitted = mutableListOf<Emitted>()
        root.imeState.keyboardEmitterForTest = { state, overlapPx, _, visible, sx, sy, fw, fh ->
            emitted.add(Emitted(state, overlapPx, visible, sx, sy, fw, fh))
        }

        root.emitKeyboardEvent(state = "didShow", progress = 1f)
        assertEquals(1, emitted.size)
        assertEquals(192, emitted.last().overlapPx)
        assertTrue(emitted.last().visible)
        assertEquals(0.0, emitted.last().screenX, 0.01)
        assertEquals(508.0 / root.density, emitted.last().screenY, 0.01)
        assertEquals(400.0 / root.density, emitted.last().frameW, 0.01)
        assertEquals(336.0 / root.density, emitted.last().frameH, 0.01)

        // Host scrolls the card up by 150px (window y = 150..550) -> overlap updates to 42.
        root.offsetTopAndBottom(-150)
        root.reconcileImeOverlapIfMoved()
        assertEquals(42, emitted.last().overlapPx)
        assertTrue(emitted.last().visible)

        // Host scrolls the card completely above the keyboard (window y = 50..450) -> overlap = 0, still visible!
        root.offsetTopAndBottom(-100)
        root.reconcileImeOverlapIfMoved()
        assertEquals(0, emitted.last().overlapPx)
        assertTrue(emitted.last().visible)
        assertEquals(true, root.handleKeyboardModuleCallTyped("isVisible"))
        assertEquals(0.0, root.handleKeyboardModuleCallTyped("getHeight") as Double, 0.01)

        // Host resizes the card taller via layout (window y = 50..570) -> onLayout re-measures overlap = 62.
        root.layout(16, 50, 374, 570)
        assertEquals(62, emitted.last().overlapPx)
        assertTrue(emitted.last().visible)
        // Real keyboard frame in window coordinates stays unchanged throughout card moves.
        assertEquals(508.0 / root.density, emitted.last().screenY, 0.01)
        assertEquals(336.0 / root.density, emitted.last().frameH, 0.01)
    }
}
