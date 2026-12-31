package com.bakenative

import android.app.Activity
import android.view.accessibility.AccessibilityNodeInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeScrollAccessTest {
    @Test
    fun aPageStepMovesAViewportAndStopsAtTheEnds() {
        assertEquals(800, BakeScrollAccess.pageStep(0, 1600, 800, forward = true))
        assertEquals(1600, BakeScrollAccess.pageStep(1200, 1600, 800, forward = true))
        assertEquals(0, BakeScrollAccess.pageStep(300, 1600, 800, forward = false))
        assertEquals(0, BakeScrollAccess.pageStep(0, 0, 800, forward = true))
        assertTrue(BakeScrollAccess.canMove(0, 1600, forward = true))
        assertFalse(BakeScrollAccess.canMove(0, 1600, forward = false))
        assertFalse(BakeScrollAccess.canMove(1600, 1600, forward = true))
    }

    private fun page(contentHeight: Int): Pair<BakeScroll, MutableList<Float>> {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        scroll.addView(content)
        activity.setContentView(scroll)
        scroll.applyFrame(0, 0, 400, 800)
        content.applyFrame(0, 0, 400, contentHeight)
        val heard = mutableListOf<Float>()
        scroll.setScrollDetailHandler { _, yDp, _ -> heard += yDp }
        return scroll to heard
    }

    @Test
    fun aBoxWhoseContentOverflowsIsScrollableAndPagesForAssistiveTechnology() {
        val (scroll, heard) = page(2400)
        val info = AccessibilityNodeInfo.obtain()
        scroll.onInitializeAccessibilityNodeInfo(info)
        assertTrue(info.isScrollable)
        assertTrue(info.actionList.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD))
        assertFalse(info.actionList.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD))
        assertTrue(scroll.canScrollVertically(1))
        assertFalse(scroll.canScrollVertically(-1))

        // A page forward scrolls the box a viewport down, and the page hears the scroll.
        assertTrue(scroll.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
        assertEquals(800, scroll.scrollY)
        assertTrue(heard.isNotEmpty())
        assertTrue(scroll.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
        assertEquals(1600, scroll.scrollY)
        // At the end it cannot go further, and says so.
        assertFalse(scroll.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
        assertTrue(scroll.performAccessibilityAction(android.R.id.accessibilityActionScrollUp, null))
        assertEquals(800, scroll.scrollY)
    }

    @Test
    fun aBoxThatFitsOrIsLockedIsNotScrollable() {
        val (fits, _) = page(600)
        val info = AccessibilityNodeInfo.obtain()
        fits.onInitializeAccessibilityNodeInfo(info)
        assertFalse(info.isScrollable)
        assertFalse(fits.canScrollVertically(1))

        // A modal's scroll lock: assistive technology cannot scroll the page behind it either.
        val (locked, _) = page(2400)
        locked.scrollLocked = true
        val lockedInfo = AccessibilityNodeInfo.obtain()
        locked.onInitializeAccessibilityNodeInfo(lockedInfo)
        assertFalse(lockedInfo.isScrollable)
        assertFalse(locked.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
        assertEquals(0, locked.scrollY)
    }

    /** The core counts the padding below the last child, for the finger, the app and assistive technology alike. */
    @Test
    fun aPageEndsWhereTheCoreSays() {
        val (page, _) = page(1000)
        val density = page.resources.displayMetrics.density
        page.pageHeightDp = 1200 / density
        assertTrue(page.canScrollVertically(1))
        page.scrollToDp(0f, 10_000f, animated = false)
        assertEquals(400, page.scrollY)
        assertFalse(page.canScrollVertically(1))
        assertTrue(page.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD, null))
        assertEquals(0, page.scrollY)
        assertTrue(page.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
        assertEquals(400, page.scrollY)

        page.pageHeightDp = 600 / density
        assertFalse(page.canScrollVertically(1))
    }
}
