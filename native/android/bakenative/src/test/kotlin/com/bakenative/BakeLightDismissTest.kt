package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeLightDismissTest {
    private class Page(var open: String? = "menu", var closes: Boolean = true) {
        val asked = mutableListOf<Pair<Float, Float>>()
        val dismissed = mutableListOf<String>()
        val light = BakeLightDismiss(
            openPopover = { open },
            dismissAt = { x, y ->
                asked += x to y
                closes
            },
            dismissed = { dismissed += it },
        )
    }

    @Test
    fun aTapTheCoreDismissesClosesTheOpenPopoverAndTellsThePage() {
        val page = Page()
        // A tap at (300, 500) px in a root whose page starts 0 px left and 100 px down, at 2.5 px/dp.
        page.light.down()
        assertTrue(page.light.tap(300f, 500f, 0f, 100f, 2.5f))
        assertEquals(listOf(120f to 160f), page.asked)
        assertEquals(listOf("menu"), page.dismissed)
    }

    @Test
    fun aTapInsideThePopoverOrOnItsSourceLeavesItOpen() {
        val page = Page(closes = false)
        page.light.down()
        assertFalse(page.light.tap(10f, 10f, 0f, 0f, 2f))
        assertEquals(listOf(5f to 5f), page.asked)
        assertTrue(page.dismissed.isEmpty())
    }

    @Test
    fun withNoPopoverThatATapMayCloseTheCoreIsNotAsked() {
        val page = Page(open = null)
        assertFalse(page.light.down())
        assertFalse(page.light.tap(10f, 10f, 0f, 0f, 2f))
        assertTrue(page.asked.isEmpty())
        assertTrue(page.dismissed.isEmpty())
    }

    @Test
    fun theRootKeepsAPressNoViewTookOnlyWhenItsEndHasWork() {
        // A press on plain content (no view takes ACTION_DOWN) with a field focused or a popover
        // open: the root keeps it, so the tap's end can blur the field or close the popover.
        assertTrue(keepsUnclaimedPress(down = true, handled = false, focusedField = true, popoverOpen = false))
        assertTrue(keepsUnclaimedPress(down = true, handled = false, focusedField = false, popoverOpen = true))
        // Nothing to do at its end, or a view took it, or not a press: the root leaves it alone.
        assertFalse(keepsUnclaimedPress(down = true, handled = false, focusedField = false, popoverOpen = false))
        assertFalse(keepsUnclaimedPress(down = true, handled = true, focusedField = true, popoverOpen = true))
        assertFalse(keepsUnclaimedPress(down = false, handled = false, focusedField = true, popoverOpen = true))
    }

    @Test
    fun aRootNotLaidOutYetClosesNothing() {
        val page = Page()
        page.light.down()
        assertFalse(page.light.tap(10f, 10f, 0f, 0f, 0f))
        assertTrue(page.asked.isEmpty())
    }

    @Test
    fun aPopoverThePressItselfOpenedStaysOpenWhenTheFingerLifts() {
        // A long press shows a context menu under the finger: nothing was open at its start.
        val page = Page(open = null)
        assertFalse(page.light.down())
        page.open = "context"
        assertFalse(page.light.tap(10f, 10f, 0f, 0f, 2f))
        assertTrue(page.asked.isEmpty())
        // The next press, with the menu open, may close it.
        assertTrue(page.light.down())
        assertTrue(page.light.tap(10f, 10f, 0f, 0f, 2f))
        assertEquals(listOf("context"), page.dismissed)
    }

    @Test
    fun aPressThatSwappedTheTopPopoverClosesNeither() {
        val page = Page(open = "menu")
        assertTrue(page.light.down())
        page.open = "submenu"
        assertFalse(page.light.tap(10f, 10f, 0f, 0f, 2f))
        assertTrue(page.dismissed.isEmpty())
    }
}
