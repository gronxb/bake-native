package com.bakenative

import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "mdpi")
class BakeScrollSnapTest {
    private val phases = mutableListOf<String>()
    private val expected = listOf("scrollbegindrag", "scrollenddrag", "momentumscrollend")
    private val scroll = BakeScroll(RuntimeEnvironment.getApplication())
    private val clock = shadowOf(Looper.getMainLooper())
    private var start = 0L
    private var horizontal = true

    private fun show(
        horizontal: Boolean = true, mask: Int = HANDLER_SCROLL,
        interval: Float = 0f, paging: Boolean = true, events: Boolean = true,
    ) {
        this.horizontal = horizontal
        val host = BakeViewHost(
            context = scroll.context,
            onDispatchEvent = { node, type, offset, detail ->
                if (type != "scroll") {
                    assertEquals(17L, node)
                    assertEquals(scroll.scrollY.toDouble(), offset, 0.0)
                    assertEquals(mapOf("x" to scroll.scrollX.toDouble(), "y" to scroll.scrollY.toDouble()), detail)
                    phases.add(type)
                }
            },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        host.setHandlers(scroll, 17L, mask)
        scroll.setScrollOptions(interval, paging, events)
        val content = BakeView(scroll.context)
        scroll.addView(content)
        scroll.applyFrame(0, 0, 300, 200)
        content.applyFrame(0, 0, if (horizontal) 1050 else 300, if (horizontal) 200 else 950)
    }

    private fun touch(action: Int, position: Float, ms: Long = 16) {
        if (ms > 0) clock.idleFor(ms, TimeUnit.MILLISECONDS)
        val now = SystemClock.uptimeMillis()
        if (action == MotionEvent.ACTION_DOWN) start = now
        val event = MotionEvent.obtain(start, now, action, if (horizontal) position else 30f, if (horizontal) 30f else position, 0)
        scroll.dispatchTouchEvent(event)
        event.recycle()
    }

    private fun drag(from: Float, to: Float, fling: Boolean = false) {
        touch(MotionEvent.ACTION_DOWN, from)
        touch(MotionEvent.ACTION_MOVE, (from + to) / 2)
        touch(MotionEvent.ACTION_MOVE, to)
        if (!fling) touch(MotionEvent.ACTION_MOVE, to, 250)
        touch(MotionEvent.ACTION_UP, to, if (fling) 8 else 100)
    }

    private fun settle() = clock.idleFor(4, TimeUnit.SECONDS)

    @Test fun pagingSnapsBackThenAdvancesAndSeparatesLiftFromRest() {
        show()
        drag(240f, 150f)
        assertEquals(expected.take(2), phases)
        settle()
        assertEquals(0, scroll.scrollX)
        assertEquals(expected, phases)
        drag(260f, 40f)
        settle()
        assertEquals(300, scroll.scrollX)
        assertEquals(expected + expected, phases)
    }

    @Test fun changingTheIntervalWhileDraggingUsesTheNewGridAtLift() {
        show(interval = 240f)
        touch(MotionEvent.ACTION_DOWN, 270f)
        touch(MotionEvent.ACTION_MOVE, 190f)
        touch(MotionEvent.ACTION_MOVE, 115f)
        assertEquals(155, scroll.scrollX)
        scroll.setScrollOptions(200f, true, true)
        touch(MotionEvent.ACTION_MOVE, 115f, 250)
        assertEquals(expected.take(1), phases)
        touch(MotionEvent.ACTION_UP, 115f, 100)
        assertEquals(155, scroll.scrollX)
        assertEquals(expected.take(2), phases)
        settle()
        assertEquals(200, scroll.scrollX)
        assertEquals(expected, phases)
    }

    @Test fun verticalIntervalOverridesPagingAndIncludesThePartialLastStep() {
        show(horizontal = false, interval = 140f)
        drag(180f, 65f)
        settle()
        assertEquals(140, scroll.scrollY)
        scroll.scrollToDp(0f, 600f, false)
        drag(180f, 43f)
        settle()
        assertEquals(750, scroll.scrollY)
        assertEquals(expected + expected, phases)
    }

    @Test fun aNewDragCancelsThePreviousRest() {
        show()
        drag(260f, 85f, fling = true)
        assertTrue(scroll.coaster.coasts)
        // Interrupt before the first frame. Robolectric can finish the snap in a single frame.
        touch(MotionEvent.ACTION_DOWN, 85f, 0)
        assertTrue(!scroll.coaster.coasts)
        val held = scroll.scrollX
        settle()
        assertEquals(held, scroll.scrollX)
        assertEquals(expected.take(2), phases)
        touch(MotionEvent.ACTION_MOVE, 150f)
        touch(MotionEvent.ACTION_MOVE, 180f)
        touch(MotionEvent.ACTION_UP, 180f, 250)
        settle()
        assertEquals(expected.take(2) + expected, phases)
        assertTrue(scroll.scrollX in listOf(0, 300, 600, 750))
    }

    @Test fun coastingParentTakesTouchAndChildReportsRestAtTheStoppedOffsetOnce() {
        show()
        val parent = BakeScroll(scroll.context)
        val content = BakeView(scroll.context)
        parent.addView(content)
        content.addView(scroll)
        parent.applyFrame(0, 0, 300, 200)
        content.applyFrame(0, 0, 300, 900)
        parent.setScrollOptions(0f, true, false)
        drag(260f, 85f, fling = true)
        val stopped = scroll.scrollX
        // Start the outer snap before the child's next frame.
        val now = SystemClock.uptimeMillis()
        fun send(action: Int, y: Float) {
            val event = MotionEvent.obtain(now, now, action, 30f, y, 0)
            parent.onTouchEvent(event)
            event.recycle()
        }
        send(MotionEvent.ACTION_DOWN, 150f)
        send(MotionEvent.ACTION_MOVE, 90f)
        send(MotionEvent.ACTION_UP, 90f)
        assertTrue(parent.coaster.coasts)
        assertTrue(scroll.coaster.coasts)
        assertEquals(expected.take(2), phases)
        assertEquals(parent.coaster, BakeCoasting.under(parent, 30f, 30f))
        assertTrue(!scroll.coaster.coasts)
        settle()
        assertEquals(stopped, scroll.scrollX)
        assertEquals(expected, phases)
    }

    @Test fun slowFreeDragEndsAtLiftAndAFreeFlingEndsOnlyAtRest() {
        show(paging = false)
        drag(240f, 150f)
        assertEquals(90, scroll.scrollX)
        assertEquals(expected, phases)
        drag(240f, 150f, fling = true)
        assertEquals(expected + expected.take(2), phases)
        val lifted = scroll.scrollX
        settle()
        assertTrue(scroll.scrollX > lifted)
        assertEquals(expected + expected, phases)
    }

    @Test fun smallHorizontalTapMotionDoesNotLeaveThePageOffGrid() {
        show()
        touch(MotionEvent.ACTION_DOWN, 100f)
        touch(MotionEvent.ACTION_MOVE, 97f)
        touch(MotionEvent.ACTION_UP, 97f, 250)
        settle()
        assertEquals(0, scroll.scrollX)
        assertTrue(phases.isEmpty())
    }

    @Test fun quickVerticalTapMotionDoesNotStartAFling() {
        show(horizontal = false)
        touch(MotionEvent.ACTION_DOWN, 100f)
        touch(MotionEvent.ACTION_MOVE, 97f, 8)
        touch(MotionEvent.ACTION_UP, 96f, 8)
        settle()
        assertEquals(0, scroll.scrollY)
        assertTrue(phases.isEmpty())
    }

    @Test fun noLifecycleForTapOrProgrammaticMotion() {
        show()
        touch(MotionEvent.ACTION_DOWN, 45f)
        touch(MotionEvent.ACTION_UP, 45f)
        scroll.scrollToDp(90f, 0f, true)
        settle()
        assertEquals(90, scroll.scrollX)
        assertTrue(phases.isEmpty())
    }

    @Test fun unconfiguredScrollRemainsFreeAndSnapDoesNotRequireEvents() {
        show(paging = false, events = false)
        drag(240f, 150f)
        settle()
        assertEquals(90, scroll.scrollX)
        scroll.setScrollOptions(100f, false, false)
        drag(240f, 150f)
        settle()
        assertEquals(200, scroll.scrollX)
        assertTrue(phases.isEmpty())
    }
}
