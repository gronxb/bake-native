package com.bakenative

import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * For every tree of mounted stacks, a native Back goes to the innermost active stack that can go back, and only when none
 * can to the host. An inner stack is a `<ScreenStack>` with an id of its own in a page of another one, as in a sheet.
 */
class NestedStackBackTest : StackTestBase() {
    private val dispatcher = stage.activity.onBackPressedDispatcher
    private val screen = Screen()

    /** The root is smaller than the window and not at its corner. */
    private fun Screen.inACard() = apply {
        stage.window.addView(root, FrameLayout.LayoutParams(320, 470).apply { topMargin = 56; leftMargin = 24 })
        frames(100)
    }

    /** The stack "home" with one pushed page, `list`. */
    private fun home() = screen.inACard().apply {
        addTab()
        activateTab()
        pushIn("home", "list")
    }

    private fun Screen.innerIn(page: String, id: String = "sheet") = apply {
        addStack(id, page)
        assertEquals("SETUP: the inner stack does not start", Unit, activateTab(id))
        frames(100)
    }

    /** What JavaScript does when the inner stack leaves the screen. */
    private fun Screen.unmount(id: String) {
        inStack(id, "reset")
        val slot = views.remove("bn-tab-$id")!!
        views.remove("bn-root-$id")
        (slot.parent as ViewGroup).removeView(slot)
        frames(100)
    }

    /** Each Back pops the next of [keys], and the one after the last is for the host. */
    private fun assertBackPops(vararg keys: String) {
        val before = screen.popped.size
        for (i in 1..keys.size) {
            assertTrue("Back $i of ${keys.size} is for the host", dispatcher.hasEnabledCallbacks())
            back()
            assertEquals("popped by $i Backs", keys.take(i), screen.popped.drop(before))
        }
        assertTrue("a root without a page to pop keeps Back from the host", !dispatcher.hasEnabledCallbacks())
    }

    @Test
    fun theInnerStackGoesFirstThenTheOuterOneThenTheHost() {
        home().innerIn("list").pushIn("sheet", "a").pushIn("sheet", "b")
        assertBackPops("b", "a", "list")
    }

    /** The inner stack has nothing to pop, as a sheet at its first page. */
    @Test
    fun anInnerStackAtItsFirstPageLeavesBackToTheOuterOne() {
        home().innerIn("list")
        assertBackPops("list")
    }

    @Test
    fun afterTheInnerStackClosedBackIsForTheOuterOne() {
        home().innerIn("list").pushIn("sheet", "a").unmount("sheet")
        assertBackPops("list")
    }

    @Test
    fun anInnerStackThatTurnsInactiveLeavesBackToTheOuterOne() {
        home().innerIn("list").pushIn("sheet", "a").inStack("sheet", "deactivate")
        assertBackPops("list")
    }

    /** The outer stack can be activated after the inner one: a renderer runs the effects of children first. */
    @Test
    fun aLaterActivationOfTheOuterStackChangesNothing() {
        home().innerIn("list").pushIn("sheet", "a").activateTab()
        assertBackPops("a", "list")
    }

    /** Both come in one commit, and the page of the inner one is pushed before the page that holds it. */
    @Test
    fun anInnerStackThatComesBeforeItsOuterOne() {
        screen.inACard().apply {
            addTab()
            addPage("home", "list")
            innerIn("list").pushIn("sheet", "a")
            activateTab()
            pushIn("home", "list")
        }
        assertBackPops("a", "list")
    }

    /** A page over the one that holds the inner stack: the user does not see the inner one. */
    @Test
    fun aPageThatCoversTheInnerStackGoesFirst() {
        home().innerIn("list").pushIn("sheet", "a").pushIn("home", "detail")
        assertBackPops("detail", "a", "list")
    }

    @Test
    fun aPageThatComesToACoveredStackWaits() {
        home().innerIn("list").pushIn("home", "detail").apply {
            addPage("sheet", "a")
            inStack("sheet", "push", mapOf("key" to "a", "template" to "default"))
            frames(1000)
        }
        back()
        assertEquals("popped by the first Back", "detail", screen.popped.first())
        frames(4000)
        assertEquals("the host gets Back too early", true, dispatcher.hasEnabledCallbacks())
    }

    @Test
    fun threeStacksGoFromTheInsideOut() {
        home().innerIn("list").pushIn("sheet", "a").innerIn("a", "deep").pushIn("deep", "x")
        assertBackPops("x", "a", "list")
    }

    /** `active` of the inner stack does not change while its tab is not selected, so nobody activates it again. */
    @Test
    fun anInnerStackInATabWaitsWhileAnotherTabIsSelected() {
        var forHost = 0
        // It was there before the stacks, so it hears only what they leave.
        val host = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { forHost++ }
        }
        dispatcher.addCallback(host)
        home().innerIn("list").pushIn("sheet", "a").apply {
            val home = views.getValue("bn-tab-home")
            addTab("search")
            home.visibility = View.GONE
            inStack("home", "deactivate")
            activateTab("search")
            pushIn("search", "found")
            back()
            assertEquals("popped in the other tab", listOf("found"), popped.toList())
            // This root has no tab bar that could go to its first tab, so nobody here has a use for the second Back.
            back()
            assertEquals("a tab that is not selected takes Back", listOf("found"), popped.toList())
            assertEquals("the host does not get the second Back", 1, forHost)
            host.remove()
            popped.clear()
            views.getValue("bn-tab-search").visibility = View.GONE
            home.visibility = View.VISIBLE
            inStack("search", "deactivate")
            activateTab("home")
            frames(100)
        }
        assertBackPops("a", "list")
    }

    @Test
    fun theOuterStackUnmountsWhileTheInnerOneIsOpen() {
        home().innerIn("list").pushIn("sheet", "a").apply {
            unmount("home")
            inStack("sheet", "reset")
            frames(100)
        }
        assertBackPops()
        screen.pushed("next")
        assertBackPops("next")
    }

    @Test
    fun theInnerStackUnmountsFirstAndTheOuterOneInTheSameCommit() {
        home().innerIn("list").pushIn("sheet", "a").apply {
            inStack("sheet", "reset")
            unmount("home")
        }
        assertBackPops()
    }

    /** A stack without an id around one with an id. */
    @Test
    fun anInnerStackInAPageOfTheStackWithoutAnId() {
        screen.inACard().pushed("page").innerIn("page").pushIn("sheet", "a")
        assertBackPops("a", "page")
    }

    /** What `@bake-native/screens` asks in development. */
    @Test
    fun onlyStacksBesideEachOtherAreNamed() {
        fun beside(id: String) = screen.inStack(id, "beside")
        home().innerIn("list").pushIn("sheet", "a")
        assertEquals("nested", listOf(false, false), listOf(beside("home"), beside("sheet")))
        screen.innerIn("list", "second")
        assertEquals("two in one page", listOf("second", "sheet"), listOf(beside("sheet"), beside("second")))
        assertEquals("the stack around them", false, beside("home"))
        screen.views.getValue("bn-tab-second").visibility = View.GONE
        assertEquals("one of them hidden", false, beside("sheet"))
        screen.views.getValue("bn-tab-second").visibility = View.VISIBLE
        screen.inStack("second", "deactivate")
        assertEquals("one of them inactive", listOf(false, false), listOf(beside("sheet"), beside("second")))
        assertEquals("an unknown one", false, beside("other"))
    }

    /** Tabs without a "deactivate" in between: the user is in the one that was selected last, not at the newest page. */
    @Test
    fun ofTwoStacksBesideEachOtherTheOneSelectedLastTakesBack() {
        home().innerIn("list").pushIn("sheet", "a").innerIn("list", "second").pushIn("second", "b")
        screen.activateTab("sheet")
        back()
        assertEquals("the one selected last", listOf("a"), screen.popped.toList())
        screen.inStack("sheet", "deactivate")
        back()
        assertEquals("the other one, now alone", listOf("a", "b"), screen.popped.toList())
        assertBackPops("list")
    }

    /** In one commit the new tab can turn active before the old one is inactive. */
    @Test
    fun theHeaderNeverGoesBackToTheTabThatTheUserLeaves() {
        home()
        screen.addTab("search")
        screen.headerPages.clear()
        screen.activateTab("search")
        screen.inStack("home", "deactivate")
        frames(100)
        assertEquals(setOf(screen.views.getValue("bn-root-search")), screen.headerPages.toSet())
    }

    @Test
    fun theBackButtonOfTheHeaderTakesTheSameWay() {
        home().innerIn("list").pushIn("sheet", "a")
        for (keys in listOf(listOf("a"), listOf("a", "list"))) {
            screen.popByHeader()
            frames(2000)
            assertEquals("popped by the header", keys, screen.popped.toList())
        }
        assertTrue("the activity ended", !stage.activity.isFinishing)
    }

    /** The page with the inner stack is older than the page of the other root. */
    @Test
    fun ofTwoRootsTheOneWithTheLastPageGoesFirst() {
        home().innerIn("list").pushIn("sheet", "a")
        val other = Screen().show().pushed("other")
        back()
        assertEquals("popped", listOf(emptyList(), listOf("other")), listOf(screen.popped.toList(), other.popped.toList()))
        assertBackPops("a", "list")
    }
}
