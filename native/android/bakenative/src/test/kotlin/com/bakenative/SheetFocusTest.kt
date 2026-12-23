package com.bakenative

import android.view.View
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A bottom sheet is no modal for the core: the app gives the focus, in the commit that opens it. */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowModalRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
internal class SheetFocusTest : OverlayFocusPage() {
    override fun dialogDecor(): View = root.sheetState.dialog!!.window!!.decorView

    private fun openSheet(to: Long) = turn {
        batch.createView(ID_MODAL, HostNodeKind.Modal, 0)
        batch.setFrame(ID_MODAL, 0f, 0f, 200f, 200f)
        batch.insertChild(ID_PAGE, ID_MODAL, 2)
        button(ID_CONFIRM, ID_MODAL, 0)
        field(ID_FIELD, ID_MODAL, 1)
        batch.setFocus(ID_OPENER, false)
        batch.setFocus(to, true)
        ModalCore.sheet = view(ID_MODAL)
    }

    private fun closeSheet(from: Long) = turn {
        ModalCore.sheet = null
        batch.setFocus(from, false)
        batch.setFocus(ID_OPENER, true)
    }

    @Test
    fun aButtonKeepsTheFocusAndThePageFieldDoesNotTakeIt() {
        openSheet(to = ID_CONFIRM)
        assertFocusedInDialog(ID_CONFIRM)
        idle()
        assertFalse(view(ID_PAGE_FIELD).isFocused)
        assertEquals(emptyList<String>(), ModalCore.events)
        tap(ID_CONFIRM)
        assertEquals(listOf("press $ID_CONFIRM"), ModalCore.events)
    }

    @Test
    fun aFieldIsFocusedOnceAndOpensTheKeyboardOnce() {
        val keyboard = recordKeyboard()
        openSheet(to = ID_FIELD)
        assertFocusedInDialog(ID_FIELD)
        idle()
        giveDialogWindowFocus()
        assertFocusedInDialog(ID_FIELD)
        assertEquals(listOf("focus $ID_FIELD"), ModalCore.events)
        assertEquals(listOf(true), keyboard)
    }

    @Test
    fun closingTheSheetGivesTheFocusBackToTheOpener() {
        for (from in listOf(ID_CONFIRM, ID_FIELD)) {
            openSheet(to = from)
            idle()
            ModalCore.events.clear()
            closeSheet(from)
            idle()
            assertNull(root.sheetState.dialog)
            assertTrue(view(ID_OPENER).isFocused)
            assertSame(view(ID_OPENER), activity.window.decorView.findFocus())
            val expected = if (from == ID_FIELD) listOf("blur $ID_FIELD") else emptyList()
            assertEquals(expected, ModalCore.events)
            js {
                for (id in listOf(ID_CONFIRM, ID_FIELD)) {
                    batch.removeChild(ID_MODAL, id)
                    batch.releaseView(id)
                }
                batch.removeChild(ID_PAGE, ID_MODAL)
                batch.releaseView(ID_MODAL)
            }
        }
    }
}
