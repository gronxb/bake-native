package com.bakenative

import android.view.KeyEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.inputmethod.InputMethodManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The core owns the focus and says so in the commit that opens or closes a modal. The modal's view
 * then moves into its dialog's window, and a view that moves loses its Android focus.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowModalRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
internal class ModalFocusTest : OverlayFocusPage() {
    @Test
    fun theButtonHasTheFocusInTheCommitThatOpensTheModal() {
        openConfirm()
        assertFocusedInDialog(ID_CONFIRM)
        idle()
        giveDialogWindowFocus()
        assertFocusedInDialog(ID_CONFIRM)
    }

    @Test
    fun openingAModalSendsTheAppNoFocusAndNoBlur() {
        openConfirm()
        idle()
        assertFalse("the page's field did not take the focus", view(ID_PAGE_FIELD).isFocused)
        assertEquals(emptyList<String>(), ModalCore.events)
    }

    @Test
    fun closingTheModalGivesTheFocusBackToTheOpener() {
        openConfirm()
        idle()
        ModalCore.events.clear()
        closeTopModal(from = ID_CONFIRM, to = ID_OPENER)
        assertNull(root.modalState.dialog)
        assertTrue(view(ID_OPENER).isFocused)
        assertSame(view(ID_OPENER), activity.window.decorView.findFocus())
        idle()
        assertTrue(view(ID_OPENER).isFocused)
        assertFalse(view(ID_CONFIRM).isFocused)
        assertEquals(emptyList<String>(), ModalCore.events)
        tap(ID_OPENER)
        assertEquals(listOf("press $ID_OPENER"), ModalCore.events)
    }

    @Test
    fun aSecondModalTakesTheFocusAndGivesItBackToTheFirst() {
        openConfirm()
        idle()
        openModal(ID_SECOND_MODAL, ID_CONFIRM, ID_SECOND_CONFIRM) { button(ID_SECOND_CONFIRM, ID_SECOND_MODAL, 0) }
        assertFocusedInDialog(ID_SECOND_CONFIRM)
        idle()
        closeTopModal(from = ID_SECOND_CONFIRM, to = ID_CONFIRM)
        idle()
        assertFocusedInDialog(ID_CONFIRM)
    }

    @Test
    fun theFirstTapOnAButtonOfTheModalClicks() {
        openConfirm()
        idle()
        ModalCore.events.clear()
        tap(ID_CONFIRM)
        assertEquals("the focused button", listOf("press $ID_CONFIRM"), ModalCore.events)
        ModalCore.events.clear()
        tap(ID_CANCEL)
        assertEquals("a button without the focus", listOf("press $ID_CANCEL"), ModalCore.events)

        // A button that had the focus and lost it: Android must not spend the tap on giving it back.
        js {
            batch.setFocus(ID_CONFIRM, false)
            batch.setFocus(ID_CANCEL, true)
        }
        assertFalse(view(ID_CONFIRM).isFocusableInTouchMode)
        ModalCore.events.clear()
        tap(ID_CONFIRM)
        assertEquals("a button that lost the focus", listOf("press $ID_CONFIRM"), ModalCore.events)
    }

    @Test
    fun aTextFieldInAModalIsFocusedOnceAndOpensTheKeyboardOnce() {
        val imm = activity.getSystemService(InputMethodManager::class.java)
        val keyboard = recordKeyboard()
        openModal(ID_MODAL, ID_OPENER, ID_FIELD) { field(ID_FIELD, ID_MODAL, 0) }
        assertFocusedInDialog(ID_FIELD)
        idle()
        giveDialogWindowFocus()
        assertFocusedInDialog(ID_FIELD)
        assertEquals("events of the app", listOf("focus $ID_FIELD"), ModalCore.events)
        assertEquals("the keyboard opened and stayed", listOf(true), keyboard)

        // The user closes it. No request that is still waiting may open it again.
        imm.hideSoftInputFromWindow(view(ID_FIELD).windowToken, 0)
        idle()
        giveDialogWindowFocus()
        js { batch.setFrame(ID_FIELD, 0f, 10f, 100f, 40f) }
        assertEquals(listOf(true, false), keyboard)
    }

    @Test
    fun aCommitThatOpensNoModalMovesNoFocus() {
        openConfirm()
        idle()
        closeTopModal(from = ID_CONFIRM, to = ID_OPENER)
        idle()
        assertNotNull(view(ID_OPENER).parent)
        var changes = 0
        val count = ViewTreeObserver.OnGlobalFocusChangeListener { _, _ -> changes++ }
        activity.window.decorView.viewTreeObserver.addOnGlobalFocusChangeListener(count)
        repeat(3) { step -> js { batch.setFrame(ID_OPENER, 0f, step + 1f, 100f, 40f) } }
        assertTrue(view(ID_OPENER).isFocused)
        assertEquals(0, changes)
    }

    @Test
    fun theFocusTheAppMovesWhileTheModalOpensHasTheLastWord() {
        val keyboard = recordKeyboard()
        // The field's own focus event is what opens the dialog, and the app answers it with focus().
        ModalCore.onEvent = { event ->
            if (event == "focus $ID_FIELD") {
                batch.commit {
                    batch.setFocus(ID_FIELD, false)
                    batch.setFocus(ID_CONFIRM, true)
                }
            }
        }
        openModal(ID_MODAL, ID_OPENER, ID_FIELD) {
            field(ID_FIELD, ID_MODAL, 0)
            button(ID_CONFIRM, ID_MODAL, 1)
        }
        assertFocusedInDialog(ID_CONFIRM)
        idle()
        giveDialogWindowFocus()
        assertFocusedInDialog(ID_CONFIRM)
        assertEquals(listOf("focus $ID_FIELD", "blur $ID_FIELD"), ModalCore.events)
        assertFalse("no keyboard for a field without the focus", true in keyboard)
    }

    @Test
    fun outsideTouchModeThePageFieldStaysWithoutFocusAndTheKeysStartAtTheButton() {
        touchMode = false
        openConfirm()
        assertFocusedInDialog(ID_CONFIRM)
        assertSame("the page itself keeps the keys", root, activity.window.decorView.findFocus())
        idle()
        assertFocusedInDialog(ID_CONFIRM)
        assertEquals(emptyList<String>(), ModalCore.events)
        assertSame("the next key press goes on", view(ID_CANCEL), view(ID_CONFIRM).focusSearch(View.FOCUS_DOWN))
    }

    @Test
    fun outsideTouchModeAButtonMountedAndFocusedInOneCommitKeepsTheFocus() {
        touchMode = false
        js {
            button(ID_NEW_BUTTON, ID_PAGE, 2)
            batch.setFocus(ID_OPENER, false)
            batch.setFocus(ID_NEW_BUTTON, true)
        }
        assertSame(view(ID_NEW_BUTTON), activity.window.decorView.findFocus())
    }

    /** The page has the focus, so a hardware key and Back reach it. */
    private fun assertThePageGetsTheKeys(which: String) {
        assertSame("$which: focused", root, activity.window.decorView.findFocus())
        val keys = mutableListOf<Int>()
        root.setOnKeyListener { _, code, _ -> keys.add(code) }
        for (code in listOf(KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_BACK)) {
            activity.window.decorView.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        }
        root.setOnKeyListener(null)
        assertEquals("$which: keys", listOf(KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_BACK), keys)
    }

    private fun mountAndFocus(height: Float = 40f) {
        button(ID_NEW_BUTTON, ID_PAGE, 2)
        batch.setFrame(ID_NEW_BUTTON, 0f, 100f, 100f, height)
        batch.setFocus(ID_OPENER, false)
        batch.setFocus(ID_NEW_BUTTON, true)
    }

    private fun unmount() {
        batch.removeChild(ID_PAGE, ID_NEW_BUTTON)
        batch.releaseView(ID_NEW_BUTTON)
    }

    @Test
    fun outsideTouchModeThePageGetsTheKeysWhenTheFocusedViewIsRemoved() {
        touchMode = false
        js { mountAndFocus() }
        assertTrue(view(ID_NEW_BUTTON).isFocused)
        js { unmount() }
        assertThePageGetsTheKeys("removed at rest")

        js { batch.setFocus(ID_OPENER, true) }
        turn { mountAndFocus() }
        turn { unmount() }
        idle()
        assertThePageGetsTheKeys("removed before its first layout")
    }

    @Test
    fun outsideTouchModeThePageGetsTheKeysWhenTheFocusedViewIsHidden() {
        touchMode = false
        for (hidden in listOf(View.GONE, View.INVISIBLE)) {
            for (which in listOf(ID_OPENER, ID_PAGE)) {
                js { batch.setFocus(ID_OPENER, true) }
                assertTrue(view(ID_OPENER).isFocused)
                view(which).visibility = hidden
                idle()
                assertThePageGetsTheKeys("view $which, visibility $hidden")
                view(which).visibility = View.VISIBLE
                idle()
            }
        }
    }

    @Test
    fun outsideTouchModeThePageGetsTheKeysWhenTheFocusedViewHasNoSize() {
        touchMode = false
        js { mountAndFocus(height = 0f) }
        assertThePageGetsTheKeys("no size")
    }

    @Test
    fun unmountingAModalGivesTheFieldOfTheModalBelowNoFocus() {
        for (touch in listOf(true, false)) {
            touchMode = touch
            openModal(ID_MODAL, ID_OPENER, ID_CONFIRM) {
                field(ID_FIELD, ID_MODAL, 0)
                button(ID_CONFIRM, ID_MODAL, 1)
            }
            idle()
            openModal(ID_SECOND_MODAL, ID_CONFIRM, ID_SECOND_CONFIRM) { button(ID_SECOND_CONFIRM, ID_SECOND_MODAL, 0) }
            idle()
            ModalCore.events.clear()
            unmountTopModal(ID_SECOND_MODAL, listOf(ID_SECOND_CONFIRM), to = ID_CONFIRM)
            idle()
            assertFocusedInDialog(ID_CONFIRM)
            assertEquals("touch mode: $touch", emptyList<String>(), ModalCore.events)
            unmountTopModal(ID_MODAL, listOf(ID_FIELD, ID_CONFIRM), to = ID_OPENER)
            idle()
            assertTrue(view(ID_OPENER).isFocused)
        }
    }
}
