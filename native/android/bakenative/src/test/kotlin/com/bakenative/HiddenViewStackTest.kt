package com.bakenative

import android.app.Dialog
import android.view.View
import android.widget.FrameLayout
import androidx.activity.BackEventCompat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** The host hides a root as a plain view, with `GONE` or `INVISIBLE` and without `hide()` on a Fragment (#762). */
class HiddenViewStackTest : StackTestBase() {
    private val dispatcher = stage.activity.onBackPressedDispatcher
    private val hiddenAs = listOf(View.GONE, View.INVISIBLE)

    /** The root is smaller than its card, and the card is offset in the window. */
    private fun Screen.inACard(): FrameLayout = FrameLayout(stage.activity).also { card ->
        card.addView(root, FrameLayout.LayoutParams(320, 470).apply { topMargin = 20 })
        stage.window.addView(card, FrameLayout.LayoutParams(340, 500).apply { topMargin = 56 })
        frames(100)
    }

    private fun assertHidingLeavesBackToTheHost(screen: Screen, view: View) {
        for ((round, visibility) in hiddenAs.withIndex()) {
            val key = "p$round"
            screen.pushed(key)
            assertTrue("SETUP: Back is not for the page", dispatcher.hasEnabledCallbacks())
            view.visibility = visibility
            assertTrue("hidden as $visibility, it still takes Back", !dispatcher.hasEnabledCallbacks())
            frames(100)
            assertTrue("hidden as $visibility, it takes Back again", !dispatcher.hasEnabledCallbacks())
            view.visibility = View.VISIBLE
            assertTrue("shown again, it does not take Back", dispatcher.hasEnabledCallbacks())
            back()
            assertEquals("popped after the return", key, screen.popped.lastOrNull())
            assertEquals("popped pages", round + 1, screen.popped.size)
        }
    }

    @Test
    fun aRootThatTheHostHidesLeavesBackToTheHost() {
        val screen = Screen()
        screen.inACard()
        assertHidingLeavesBackToTheHost(screen, screen.root)
    }

    @Test
    fun aRootInAHiddenParentLeavesBackToTheHost() {
        val screen = Screen()
        val card = screen.inACard()
        assertHidingLeavesBackToTheHost(screen, card)
    }

    /** As a host with its own tab bar does it. The page of the hidden root came last and must not matter. */
    @Test
    fun ofTwoRootsInPlainViewsTheShownOneTakesBack() {
        val first = Screen()
        val second = Screen()
        val cards = listOf(first.inACard(), second.inACard())
        fun show(index: Int) {
            cards.forEachIndexed { i, card -> card.visibility = if (i == index) View.VISIBLE else View.GONE }
            frames(100)
        }
        show(0)
        first.pushed("a").pushed("b")
        show(1)
        second.pushed("c").pushed("d")
        show(0)
        back()
        assertEquals("popped with the first shown", listOf(listOf("b"), emptyList()), listOf(first.popped, second.popped))
        show(1)
        back()
        assertEquals("popped with the second shown", listOf(listOf("b"), listOf("d")), listOf(first.popped, second.popped))
        back()
        assertEquals("popped by the next Back", listOf(listOf("b"), listOf("d", "c")), listOf(first.popped, second.popped))
        assertTrue("the hidden root takes Back", !dispatcher.hasEnabledCallbacks())
        show(0)
        back()
        assertEquals("popped after the return", listOf(listOf("b", "a"), listOf("d", "c")), listOf(first.popped, second.popped))
    }

    /** The window of a dialog has its own Back. A hidden dialog has none, and the event goes to the activity. */
    @Test
    fun aRootInAHiddenDialogLeavesBackToTheHost() {
        val screen = Screen()
        val dialog = Dialog(stage.activity)
        dialog.setContentView(FrameLayout(stage.activity).apply { addView(screen.root, FrameLayout.LayoutParams(320, 470)) })
        withVisibleWindows { dialog.show() }
        frames(100)
        assertVisible(screen.root)
        screen.pushed("a")
        assertTrue("SETUP: the page takes no Back", dispatcher.hasEnabledCallbacks())
        dialog.hide()
        frames(100)
        assertTrue("the page in the hidden dialog takes Back", !dispatcher.hasEnabledCallbacks())
        dialog.show()
        frames(100)
        assertTrue("the page is gone after the return", screen.shows("a"))
        assertTrue("the page takes no Back after the return", dispatcher.hasEnabledCallbacks())
        dialog.dismiss()
    }

    /** The host takes the views out and says nothing: no `destroy()`. The page that came last goes with its root. */
    @Test
    fun aRootThatWasTakenOutLeavesBackToTheOtherOneAndToTheHost() {
        val first = Screen()
        val second = Screen()
        val cards = listOf(first.inACard(), second.inACard())
        first.pushed("a").pushed("b")
        second.pushed("c")
        stage.window.removeView(cards[1])
        assertTrue("the root that is left takes no Back", dispatcher.hasEnabledCallbacks())
        back()
        assertEquals("popped", listOf(listOf("b"), emptyList()), listOf(first.popped, second.popped))
        cards[0].removeView(first.root)
        assertTrue("a root out of the window takes Back", !dispatcher.hasEnabledCallbacks())
        frames(100)
        assertTrue("a root out of the window takes Back again", !dispatcher.hasEnabledCallbacks())
        assertEquals("popped after both left", listOf(listOf("b"), emptyList()), listOf(first.popped, second.popped))
    }

    /** With a page in a tab that is not selected, and on the second tab, where Back would go to the first one. */
    @Test
    fun aHiddenRootWithTabsLeavesBackToTheHost() {
        val screen = Screen()
        val card = screen.inACard()
        screen.tabWithAPage()
        for (selected in listOf("home", "inbox")) {
            if (selected == "inbox") screen.addTab("inbox")
            screen.activateTab(selected)
            assertTrue("SETUP: Back is not for $selected", dispatcher.hasEnabledCallbacks())
            for (visibility in hiddenAs) {
                card.visibility = visibility
                assertTrue("$selected, hidden as $visibility, takes Back", !dispatcher.hasEnabledCallbacks())
                card.visibility = View.VISIBLE
                assertTrue("$selected, shown again, does not take Back", dispatcher.hasEnabledCallbacks())
            }
        }
        screen.activateTab("home")
        back()
        assertEquals("popped after the return", listOf("inTab"), screen.popped.toList())
    }

    @Test
    fun backStillWorksAfterTheAppWasInTheBackground() {
        val screen = Screen()
        screen.inACard()
        screen.pushed("a").pushed("b")
        for (key in listOf("b", "a")) {
            stage.background { frames(100) }
            assertTrue("the callback is lost on the return", dispatcher.hasEnabledCallbacks())
            frames(100)
            back()
            assertEquals("popped after the return", key, screen.popped.last())
        }
        assertEquals("popped", listOf("b", "a"), screen.popped.toList())
    }

    /** Android tells a view nothing about its parent while the window is not shown. */
    @Test
    fun aRootThatIsHiddenOrShownInTheBackground() {
        val screen = Screen()
        val card = screen.inACard()
        screen.pushed("a")
        stage.background { card.visibility = View.GONE }
        frames(100)
        assertTrue("hidden meanwhile, it takes Back", !dispatcher.hasEnabledCallbacks())
        stage.background { card.visibility = View.VISIBLE }
        frames(100)
        back()
        assertEquals("shown meanwhile, popped", listOf("a"), screen.popped.toList())
    }

    /** Hides the page below for some frames of a pop, as a transition does with a screen. [letGo] ends a gesture. */
    private fun assertPopGoesOn(screen: Screen, letGo: () -> Unit = {}) {
        val below = screen.views.getValue("a")
        for (visibility in listOf(View.INVISIBLE, View.GONE, View.VISIBLE)) {
            below.visibility = visibility
            frames(16)
            assertTrue("the stack lost Back during the pop", dispatcher.hasEnabledCallbacks())
        }
        assertTrue("SETUP: the pop has ended already", "b" !in screen.popped)
        letGo()
        frames(2000)
        assertEquals("popped", listOf("b"), screen.popped.toList())
        assertEquals("pages left", 1, screen.pageCount)
        assertTrue("the page below is not shown", screen.shows("a"))
        back()
        assertEquals("popped by the next Back", listOf("b", "a"), screen.popped.toList())
    }

    @Test
    fun aRunningPopGoesOnWhileThePageBelowIsHidden() {
        val screen = Screen()
        screen.inACard()
        screen.pushed("a").pushed("b")
        dispatcher.onBackPressed()
        frames(32)
        assertPopGoesOn(screen)
    }

    /** From API 34 the system's gesture moves the pop. */
    @Test
    @Config(sdk = [34, 35])
    fun aBackGestureGoesOnWhileThePageBelowIsHidden() {
        val screen = Screen()
        screen.inACard()
        screen.pushed("a").pushed("b")
        dispatcher.dispatchOnBackStarted(BackEventCompat(0f, 0f, 0f, BackEventCompat.EDGE_LEFT))
        frames(100)
        dispatcher.dispatchOnBackProgressed(BackEventCompat(40f, 0f, 0.3f, BackEventCompat.EDGE_LEFT))
        frames(16)
        assertTrue("SETUP: the gesture does not show the page below", screen.shows("a"))
        assertPopGoesOn(screen, letGo = dispatcher::onBackPressed)
    }
}
