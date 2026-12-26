package com.bakenative

import android.view.View
import android.widget.FrameLayout
import androidx.activity.BackEventCompat
import androidx.fragment.app.Fragment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** `preventDismiss`: a native back leaves the page alone and tells the app, once for each try. */
class ProtectedPageTest : StackTestBase() {
    private val dispatcher = stage.activity.onBackPressedDispatcher
    private fun gestureEvent(progress: Float) = BackEventCompat(progress * 100, 0f, progress, BackEventCompat.EDGE_LEFT)

    /** The root is smaller than its card, and the card is offset in the window. */
    private fun card() = Screen().also { screen ->
        val card = FrameLayout(stage.activity)
        card.addView(screen.root, FrameLayout.LayoutParams(320, 470).apply { topMargin = 20 })
        stage.window.addView(card, FrameLayout.LayoutParams(340, 500).apply { topMargin = 56 })
        frames(100)
    }

    private fun assertStays(screen: Screen, key: String, tries: Int) {
        assertEquals("told", List(tries) { key }, screen.prevented)
        assertEquals("popped", emptyList<String>(), screen.popped)
        assertTrue("the page is not on screen", screen.shows(key))
    }

    @Test
    fun systemBackTellsOnceForEachTry() {
        val screen = card()
        screen.pushed("a").pushed("b").protect("b")
        for (round in 1..2) {
            back()
            assertStays(screen, "b", round)
        }
        screen.protect("b", on = false)
        back()
        assertEquals("popped when it is free again", listOf("b"), screen.popped)
        back()
        assertEquals("the page below was never protected", listOf("b", "a"), screen.popped)
        assertEquals("told", 2, screen.prevented.size)
    }

    @Test
    fun theHeaderButtonTellsToo() {
        val screen = card()
        screen.pushed("a").protect("a")
        screen.popByHeader()
        frames(1000)
        assertStays(screen, "a", 1)
        screen.protect("a", on = false).popByHeader()
        frames(1000)
        assertEquals("popped", listOf("a"), screen.popped)
    }

    @Test
    fun theFlagThatComesWithThePushHolds() {
        val screen = card()
        screen.startPush("a")
        screen.protect("a")
        frames(1000)
        back()
        assertStays(screen, "a", 1)
    }

    /** From API 34 the system's gesture previews the page below. A page that stays has no preview. */
    @Test
    @Config(sdk = [34, 35])
    fun aBackGestureShowsNoPreviewAndTellsAtItsEnd() {
        val screen = card()
        screen.pushed("a").pushed("b").protect("b")
        dispatcher.dispatchOnBackStarted(gestureEvent(0f))
        frames(100)
        dispatcher.dispatchOnBackProgressed(gestureEvent(0.4f))
        frames(100)
        assertFalse("the page below shows", screen.shows("a"))
        assertEquals("told before the end", emptyList<String>(), screen.prevented)
        back()
        assertStays(screen, "b", 1)
        dispatcher.dispatchOnBackStarted(gestureEvent(0f))
        dispatcher.dispatchOnBackCancelled()
        frames(1000)
        assertStays(screen, "b", 1)
    }

    @Test
    @Config(sdk = [34, 35])
    fun aPageThatIsFreeBeforeTheGestureEndsGoes() {
        val screen = card()
        screen.pushed("a").protect("a")
        dispatcher.dispatchOnBackStarted(gestureEvent(0f))
        frames(100)
        screen.protect("a", on = false)
        back()
        assertEquals("popped", listOf("a"), screen.popped)
        assertEquals("told", emptyList<String>(), screen.prevented)
    }

    /** The app removes the page while the finger is still down. */
    @Test
    @Config(sdk = [34, 35])
    fun aPageThatTheAppRemovesDuringAGestureGoesOnce() {
        val screen = card()
        screen.pushed("a").pushed("b").protect("b")
        dispatcher.dispatchOnBackStarted(gestureEvent(0f))
        frames(100)
        screen.popByApp()
        frames(1000)
        dispatcher.dispatchOnBackCancelled()
        frames(1000)
        assertEquals("popped", listOf("b"), screen.popped)
        assertEquals("told", emptyList<String>(), screen.prevented)
        assertTrue("the page below is not on screen", screen.shows("a"))
    }

    @Test
    fun theAppRemovesAProtectedPage() {
        val screen = card()
        screen.pushed("a").protect("a")
        screen.popByApp()
        frames(1000)
        assertEquals("popped", listOf("a"), screen.popped)
        assertEquals("told", emptyList<String>(), screen.prevented)
        assertFalse("Back is still taken", dispatcher.hasEnabledCallbacks())
    }

    /** The second Back comes while the free page above still animates out. */
    @Test
    fun aProtectedPageUnderAFreeOneStaysAfterTwoQuickBacks() {
        val screen = card()
        screen.pushed("a").protect("a").pushed("b")
        dispatcher.onBackPressed()
        frames(48)
        dispatcher.onBackPressed()
        frames(2000)
        assertEquals("popped", listOf("b"), screen.popped)
        assertEquals("told", listOf("a"), screen.prevented)
        assertTrue("the protected page is not on screen", screen.shows("a"))
    }

    @Test
    fun aPageOfTheHostAboveIsNotAsked() {
        val screen = card()
        screen.pushed("a").protect("a")
        val hosts = Fragment()
        manager.beginTransaction().add(hosts, "host").addToBackStack("host").commit()
        frames(100)
        back()
        assertFalse("the host's page is still there", hosts.isAdded)
        assertEquals("told", emptyList<String>(), screen.prevented)
        back()
        assertStays(screen, "a", 1)
    }

    @Test
    fun aHiddenRootLeavesBackToTheHost() {
        val screen = card()
        screen.pushed("a").protect("a")
        screen.root.visibility = View.GONE
        assertFalse("a hidden root takes Back", dispatcher.hasEnabledCallbacks())
        screen.root.visibility = View.VISIBLE
        back()
        assertStays(screen, "a", 1)
    }

    @Test
    fun aModalOverTheProtectedPageGoesFirst() {
        val screen = card()
        screen.pushed("a").protect("a")
        screen.openModal()
        back()
        assertEquals("modals closed", 1, screen.modalsClosed)
        assertEquals("told", emptyList<String>(), screen.prevented)
        back()
        assertStays(screen, "a", 1)
    }

    @Test
    fun aPageInATabStays() {
        val screen = card().tabWithAPage().protectInTab("inTab")
        back()
        assertStays(screen, "inTab", 1)
        screen.popByHeader()
        frames(1000)
        assertStays(screen, "inTab", 2)
        screen.protectInTab("inTab", on = false)
        back()
        assertEquals("popped", listOf("inTab"), screen.popped)
    }

    /** A stack in the protected page, as in a sheet. Only its own pages go without a question. */
    @Test
    fun aStackInAProtectedPageGoesBackToItsFirstPageAndThenTells() {
        val screen = card().tabWithAPage().protectInTab("inTab")
        screen.addStack("sheet", "inTab")
        assertEquals("SETUP: the inner stack does not start", Unit, screen.activateTab("sheet"))
        frames(100)
        screen.pushIn("sheet", "free")
        back()
        assertEquals("popped", listOf("free"), screen.popped)
        assertEquals("a free page of the inner stack asked", emptyList<String>(), screen.prevented)
        back()
        screen.popByHeader()
        frames(1000)
        assertEquals("told", listOf("inTab", "inTab"), screen.prevented)
        assertEquals("popped", listOf("free"), screen.popped)
        screen.protectInTab("inTab", on = false)
        back()
        assertEquals("popped when it is free again", listOf("free", "inTab"), screen.popped)
    }

    /** The protected page is in the inner stack. The page around it stays too, and is not asked. */
    @Test
    fun aProtectedPageOfAnInnerStackTellsForItself() {
        val screen = card().tabWithAPage()
        screen.addStack("sheet", "inTab")
        assertEquals("SETUP: the inner stack does not start", Unit, screen.activateTab("sheet"))
        frames(100)
        screen.pushIn("sheet", "draft").protectInTab("draft", id = "sheet")
        back()
        assertStays(screen, "draft", 1)
        screen.popByHeader()
        frames(1000)
        assertStays(screen, "draft", 2)
    }
}
