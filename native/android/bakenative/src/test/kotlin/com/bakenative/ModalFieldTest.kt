package com.bakenative

import android.view.inputmethod.EditorInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What the user typed into a field of a modal survives the ways the modal can move or end. */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowModalRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
internal class ModalFieldTest : OverlayFocusPage() {
    private val typed get() = view(ID_FIELD) as BakeTextInput

    private fun fieldEvents() = ModalCore.events.filter { it.endsWith(" $ID_FIELD") }

    /** The user has the focus in the modal's field and types. */
    private fun type(text: String) {
        openModal(ID_MODAL, ID_OPENER, ID_FIELD) { field(ID_FIELD, ID_MODAL, 0) }
        idle()
        if (!typed.isFocused) typed.requestFocus()
        typed.append(text)
        idle()
        ModalCore.events.clear()
    }

    @Test
    fun closingTheModalCommitsTheValue() {
        type("abc")
        closeTopModal(from = ID_FIELD, to = ID_OPENER)
        idle()
        assertEquals(listOf("change $ID_FIELD", "blur $ID_FIELD"), fieldEvents())
        assertTrue(view(ID_OPENER).isFocused)
    }

    @Test
    fun unmountingTheModalCommitsTheValueOnce() {
        type("abc")
        val gone = typed
        unmountTopModal(ID_MODAL, listOf(ID_FIELD), to = ID_OPENER)
        idle()
        assertEquals(listOf("change $ID_FIELD"), fieldEvents())
        assertFalse(gone.isFocused)
        assertTrue(view(ID_OPENER).isFocused)
    }

    @Test
    fun aFieldWithTheIdOfAReleasedOneDoesNotGetItsFocus() {
        type("abc")
        unmountTopModal(ID_MODAL, listOf(ID_FIELD), to = ID_OPENER)
        idle()
        assertFalse(view(ID_PAGE_FIELD).isFocused)
        ModalCore.events.clear()
        openModal(ID_MODAL, ID_OPENER, ID_CONFIRM) {
            field(ID_FIELD, ID_MODAL, 0)
            button(ID_CONFIRM, ID_MODAL, 1)
        }
        idle()
        assertFalse(typed.isFocused)
        assertFocusedInDialog(ID_CONFIRM)
        assertEquals(emptyList<String>(), ModalCore.events)
    }

    @Test
    fun destroyingTheRootCommitsTheValue() {
        type("abc")
        root.destroy()
        assertEquals(1, ModalCore.events.count { it == "change $ID_FIELD" })
        assertFalse(typed.isFocused)
    }

    /** A floating layer takes the modal out of its dialog, into the page's window. */
    private fun moveTheModalIntoThePage() {
        ModalCore.inPage = true
        js { batch.setFrame(ID_MODAL, 0f, 0f, 200f, 180f) }
        assertSame(activity.window.decorView, view(ID_MODAL).rootView)
    }

    // The core only notes the focus that the user moves. It sends no command back.
    @Test
    fun theFieldTheUserTappedKeepsTheFocusWhenTheModalMoves() {
        openModal(ID_MODAL, ID_OPENER, ID_CONFIRM) {
            button(ID_CONFIRM, ID_MODAL, 0)
            field(ID_FIELD, ID_MODAL, 1)
        }
        idle()
        assertTrue(typed.requestFocus())
        idle()
        assertEquals(listOf("focus $ID_FIELD"), ModalCore.events)
        ModalCore.events.clear()
        moveTheModalIntoThePage()
        assertSame(typed, typed.rootView.findFocus())
        assertEquals(emptyList<String>(), ModalCore.events)
    }

    @Test
    fun aFieldTheUserLeftDoesNotTakeTheFocusWhenTheModalMoves() {
        type("abc")
        val keyboard = recordKeyboard()
        // The user taps outside the field.
        dismissKeyboardForUserInteraction(view(ID_MODAL))
        idle()
        assertFalse(typed.isFocused)
        assertEquals(listOf("change $ID_FIELD", "blur $ID_FIELD"), fieldEvents())
        ModalCore.events.clear()
        moveTheModalIntoThePage()
        assertFalse(typed.isFocused)
        assertEquals(emptyList<String>(), ModalCore.events)
        assertFalse("no keyboard", true in keyboard)
    }

    @Test
    fun aSyllableBeingComposedStaysWholeWhenTheModalMoves() = composeWhileTheModalMoves()

    /** With a hardware keyboard the page itself is ready to take the focus. */
    @Test
    fun outsideTouchModeASyllableBeingComposedStaysWholeWhenTheModalMoves() {
        touchMode = false
        composeWhileTheModalMoves()
    }

    private fun composeWhileTheModalMoves() {
        type("")
        val before = typed.onCreateInputConnection(EditorInfo())!!
        before.setComposingText("\uD55C", 1)
        assertEquals("\uD55C", typed.text.toString())
        ModalCore.events.clear()

        moveTheModalIntoThePage()
        assertSame("the field keeps the focus", typed, typed.rootView.findFocus())
        assertEquals("\uD55C", typed.text.toString())
        assertEquals(1, typed.selectionStart)
        assertEquals("the composition ended, nothing else", listOf("compositionend $ID_FIELD"), ModalCore.events)

        // The keyboard starts anew. The old connection closes late, as Android does it.
        val after = typed.onCreateInputConnection(EditorInfo())!!
        after.setComposingText("\uAE00", 1)
        assertEquals("\uD55C\uAE00", typed.text.toString())
        before.closeConnection()
        after.finishComposingText()
        assertEquals("\uD55C\uAE00", typed.text.toString())
    }
}
