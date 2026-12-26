package com.bakenative

import android.app.Activity
import android.os.SystemClock
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A view that was scrolled and now has `overflow: hidden` stays where it is: no finger and no screen reader moves it, and
 * taps go to the content that shows there. The core marks it with bit 24 of the handlers.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class HeldScrollTest {
    private val held = 1 shl 24
    private val events = mutableListOf<Pair<Long, String>>()
    private lateinit var host: BakeViewHost
    private lateinit var root: BakeView
    private lateinit var scroll: BakeScroll

    /** A box of 400 x 300 that is 50 below the top, with rows of 100. Row n is node 10 + n, the box is node 1. */
    private fun show() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        host = BakeViewHost(
            context = activity,
            onDispatchEvent = { node, type, _, _ -> events += node to type },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        root = BakeView(activity)
        scroll = BakeScroll(activity)
        root.addView(scroll)
        activity.setContentView(root)
        root.applyFrame(0, 0, 400, 800)
        scroll.applyFrame(0, 50, 400, 50 + 300)
        for (n in 0 until 10) {
            val row = BakeView(activity)
            scroll.addView(row)
            row.applyFrame(0, n * 100, 200, n * 100 + 100)
            host.setHandlers(row, 10L + n, HANDLER_PRESS)
        }
        host.setHandlers(scroll, 1L, 0)
        scroll.scrollTo(0, 400)
        assertTrue("SETUP: there is content below", scroll.canScrollVertically(1))
    }

    private fun touch(vararg path: Pair<Float, Float>) {
        val start = SystemClock.uptimeMillis()
        val points = path.toList()
        for ((i, at) in (points + points.last()).withIndex()) {
            val action = when (i) {
                0 -> MotionEvent.ACTION_DOWN
                points.size -> MotionEvent.ACTION_UP
                else -> MotionEvent.ACTION_MOVE
            }
            val event = MotionEvent.obtain(start, start + i * 16L, action, at.first, at.second, 0)
            root.dispatchTouchEvent(event)
            event.recycle()
        }
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
    }

    private fun drag() = touch(100f to 300f, 100f to 240f, 100f to 180f, 100f to 120f)

    private fun canScroll(): Boolean {
        val info = AccessibilityNodeInfo.obtain()
        scroll.onInitializeAccessibilityNodeInfo(info)
        return info.isScrollable
    }

    @Test
    fun aHeldViewStaysAtItsOffsetUntilItScrollsAgain() {
        show()
        host.setHandlers(scroll, 1L, held)
        drag()
        assertEquals("a finger does not move it", 400, scroll.scrollY)
        assertFalse("a screen reader does not either", canScroll())
        assertFalse(scroll.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD, null))
        assertEquals(400, scroll.scrollY)

        host.setHandlers(scroll, 1L, 0)
        assertEquals("it goes on from there", 400, scroll.scrollY)
        assertTrue(canScroll())
        drag()
        assertTrue("a finger moves it again: ${scroll.scrollY}", scroll.scrollY > 400)
    }

    @Test
    fun aTapReachesTheRowThatShowsThere() {
        show()
        host.setHandlers(scroll, 1L, held)
        // 30 below the top of the box, which is the row at 400.
        touch(100f to 80f)
        assertEquals(listOf(14L to "press"), events)
    }

    /** A box that takes presses itself still gets them where no row is. */
    @Test
    fun aTapOnTheHeldViewItselfIsItsPress() {
        show()
        host.setHandlers(scroll, 1L, held or HANDLER_PRESS)
        touch(300f to 80f)
        assertEquals(listOf(1L to "press"), events)
    }

    /** Only a dialog locks the page. A commit that changes the handlers of the page does not open it, and it takes no press. */
    @Test
    fun aPageThatIsLockedByADialogStaysLocked() {
        show()
        host.rootViewProvider = { scroll }
        scroll.scrollLocked = true
        for (mask in listOf(HANDLER_PRESS, HANDLER_PRESS or held, 0)) {
            host.setHandlers(scroll, 1L, mask)
            assertTrue("handlers $mask", scroll.scrollLocked)
            touch(300f to 80f)
            drag()
            assertEquals(400, scroll.scrollY)
        }
        assertEquals(emptyList<Pair<Long, String>>(), events)
    }
}
