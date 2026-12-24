package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.os.Looper
import android.view.View
import android.view.WindowInsets
import android.widget.LinearLayout
import android.widget.ScrollView
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config

/**
 * A root that is a card in a scrolling page of the host, with an open keyboard. The law: the last thing the page was told is
 * the part of the card that the keyboard covers now, wherever the host has moved the card and however high it has made it.
 * Only the host acts here. A test that called our own measuring would not show whether anything listens to the host.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = WINDOW_400_BY_800)
class BakeImeCardTest {
    private val events = mutableListOf<Pair<String, Int>>()
    private val controller: ActivityController<Activity> = visibleActivity()
    private val root = BakeNativeRootView.run {
        skipNativeInitForTest = true
        try {
            BakeNativeRootView(controller.get())
        } finally {
            skipNativeInitForTest = false
        }
    }
    private val page = ScrollView(controller.get())

    init {
        root.ignoresSafeArea = true
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        val column = LinearLayout(controller.get()).apply { orientation = LinearLayout.VERTICAL }
        for ((view, height) in listOf(View(controller.get()) to ABOVE, root to CARD, View(controller.get()) to BELOW)) {
            column.addView(view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, height))
        }
        page.addView(column)
        controller.get().setContentView(page)
        frame()
        // As after a keyboard without a movement: the inset is there, and the next frame reports it.
        root.applyImeWindowInsets(WindowInsets.Builder().setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, KEYBOARD)).build())
        frame()
    }

    @After
    fun close() {
        controller.pause().stop().destroy()
    }

    /** What the system does in one frame. Nothing here is ours. */
    private fun frame() {
        shadowOf(Looper.getMainLooper()).idle()
        page.viewTreeObserver.dispatchOnScrollChanged()
        page.viewTreeObserver.dispatchOnPreDraw()
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** From the two edges in the window, which the host decides. */
    private fun covered(): Int {
        val at = IntArray(2).also(root::getLocationInWindow)
        return (at[1] + root.height - (page.rootView.height - KEYBOARD)).coerceIn(0, root.height)
    }

    private fun check(name: String, right: Int) {
        assertEquals("$name: the test's own geometry", right, covered())
        assertEquals("$name: the last event", "didShow" to right, events.lastOrNull())
    }

    @Test
    fun theCardIsToldWhatTheKeyboardCoversAfterTheHostScrolls() {
        val open = covered()
        check("open", open)
        for (y in listOf(50, 120, 0)) {
            page.scrollTo(0, y)
            frame()
            check("scrolled to $y", open - y)
        }
    }

    @Test
    fun aCardThatLeavesTheKeyboardStillHasAnOpenKeyboard() {
        val open = covered()
        page.scrollTo(0, open + 40)
        frame()
        check("above the keyboard", 0)
        assertEquals(true, root.handleKeyboardModuleCallTyped("isVisible"))
    }

    @Test
    fun theCardIsToldWhatTheKeyboardCoversAfterTheHostResizesIt() {
        val open = covered()
        for (more in listOf(60, -60)) {
            root.layoutParams = root.layoutParams.apply { height = CARD + more }
            frame()
            check("$more px higher", open + more)
        }
    }

    /** No layout of the card runs, and nothing scrolls. */
    @Test
    fun theCardIsToldWhatTheKeyboardCoversAfterAParentMoves() {
        val open = covered()
        (root.parent as View).translationY = -70f
        frame()
        check("the parent 70 px higher", open - 70)
    }

    /** A page that stands still says nothing twice. */
    @Test
    fun framesWithoutAChangeSayNothing() {
        val before = events.toList()
        repeat(20) { frame() }
        assertEquals(before, events)
    }

    private companion object {
        const val ABOVE = 200
        const val CARD = 400
        const val BELOW = 1200
        const val KEYBOARD = 336
    }
}
