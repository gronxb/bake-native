package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** What Android sends across the native boundary. The core and device tests check the final DOM recipient. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class LiftedPointerTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val page = FrameLayout(activity)
    private val card = BakeView(activity)
    private val row = BakeView(activity)
    private val badge = BakeView(activity)
    private val events = mutableListOf<String>()
    private val presses = mutableListOf<Double>()
    private var onDown: () -> Unit = {}
    private var onUp: () -> Unit = {}
    private val host = createPointerTestHost(activity) { node, type, payload, _ ->
        events += "$node $type"
        if (type == "press") presses += payload
        if (type == "pointerdown") onDown()
        if (type == "pointerup") onUp()
    }
    private val relay = HANDLER_PRESS or HOST_PRESS_RELAY

    private fun mount(mask: Int) {
        page.addView(card)
        card.addView(row)
        card.addView(badge)
        activity.setContentView(page)
        page.layout(0, 0, 480, 640)
        card.applyFrame(40, 80, 280, 240)
        row.applyFrame(0, 0, 180, 100)
        badge.applyFrame(0, 0, 60, 60)
        host.setHandlers(row, 2L, HANDLER_PRESS)
        host.setHandlers(badge, 3L, mask)
        assertTrue("SETUP: lifted badge is on screen", badge.isAttachedToWindow && badge.parent === row.parent)
        assertFalse(badge.isClickable)
    }

    private fun send(action: Int, x: Float = 59f, start: Long = 100L) {
        val time = when (action) {
            MotionEvent.ACTION_DOWN -> start
            MotionEvent.ACTION_MOVE -> start + 10
            else -> start + 20
        }
        val event = MotionEvent.obtain(start, time, action, card.left + x, card.top + 20f, 0)
        try { page.dispatchTouchEvent(event) } finally { event.recycle() }
    }

    @Test fun anInSlopReleaseAcrossTheEdgeStillSendsTheTapToCore() {
        mount(relay)
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP, 61f)
        assertEquals(listOf("3 press"), events)
    }

    @Test fun acquiringAnOwnClickInPointerUpDispatchesOnce() {
        mount(relay or HANDLER_POINTER)
        onUp = { host.setHandlers(badge, 3L, HANDLER_POINTER or HANDLER_PRESS) }
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP)
        assertTrue(badge.isClickable)
        assertEquals(listOf("3 pointerdown", "3 pointerup", "3 press"), events)
    }

    private fun mountPointerChild() {
        mount(relay)
        val child = BakeView(activity)
        badge.addView(child)
        child.applyFrame(0, 0, badge.width, badge.height)
        host.setHandlers(child, 4L, HANDLER_POINTER)
        onUp = { host.setHandlers(badge, 3L, HANDLER_PRESS) }
    }

    private fun checkChildTap(endX: Float) {
        mountPointerChild()
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP, endX)
        assertTrue("SETUP: pointerup added the badge's own click", badge.isClickable)
        assertEquals(listOf("4 pointerdown", "4 pointerup", "3 press"), events)
        assertEquals("the core needs the original down time", listOf(-101.0), presses)
    }

    @Test fun aPointerChildKeepsTheBorrowedTapAcrossTheBadgeEdge() = checkChildTap(61f)

    @Test fun aPointerChildKeepsTheBorrowedTapInsideTheBadge() = checkChildTap(59f)

    private fun changeDuringHold(endX: Float) {
        mountPointerChild()
        onUp = {}
        send(MotionEvent.ACTION_DOWN)
        host.setHandlers(badge, 3L, HANDLER_PRESS)
        send(MotionEvent.ACTION_UP, endX)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("4 pointerdown", "4 pointerup", "3 press"), events)
        assertEquals(listOf(-101.0), presses)
    }

    @Test fun addingAClickDuringTheHoldKeepsTheRelayAcrossTheEdge() = changeDuringHold(61f)

    @Test fun addingAClickDuringTheHoldKeepsTheRelayInside() = changeDuringHold(59f)

    @Test fun aClickAddedInPointerDownAppliesToTheNextTouch() {
        mountPointerChild()
        onUp = {}
        onDown = { host.setHandlers(badge, 3L, HANDLER_PRESS) }
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_MOVE, 58f)
        assertFalse("the relay has no native pressed look", badge.isPressed)
        send(MotionEvent.ACTION_UP)
        onDown = {}
        send(MotionEvent.ACTION_DOWN, start = 200L)
        send(MotionEvent.ACTION_UP, start = 200L)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(-101.0, 0.0), presses)
    }

    @Test fun cancellingTheBorrowedTouchLeavesTheNextClickToTheBadge() {
        mountPointerChild()
        onUp = {}
        send(MotionEvent.ACTION_DOWN)
        host.setHandlers(badge, 3L, HANDLER_PRESS)
        send(MotionEvent.ACTION_CANCEL)
        assertFalse(badge.isPressed)
        send(MotionEvent.ACTION_DOWN, start = 200L)
        send(MotionEvent.ACTION_UP, start = 200L)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("4 pointerdown", "4 pointercancel", "4 pointerdown", "4 pointerup", "3 press"), events)
        assertEquals(listOf(0.0), presses)
    }

    @Test fun replacingTheBindingDuringTheHoldDropsTheTap() {
        mountPointerChild()
        onUp = {}
        send(MotionEvent.ACTION_DOWN)
        host.setHandlers(badge, 3L, 0)
        host.setHandlers(badge, 3L, HANDLER_PRESS)
        send(MotionEvent.ACTION_UP)
        assertEquals(listOf("4 pointerdown", "4 pointerup"), events)
    }

    @Test fun aDirectRelayKeepsItsTouchWhenItBecomesClickableDuringTheHold() {
        mount(relay or HANDLER_POINTER)
        send(MotionEvent.ACTION_DOWN)
        host.setHandlers(badge, 3L, HANDLER_PRESS or HANDLER_POINTER)
        send(MotionEvent.ACTION_MOVE, 58f)
        assertFalse(badge.isPressed)
        send(MotionEvent.ACTION_UP)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(-101.0), presses)
    }

    @Test fun aPointerChildCannotGiveTheTapToAReplacementBinding() {
        mountPointerChild()
        onUp = {
            host.setHandlers(badge, 3L, 0)
            host.setHandlers(badge, 3L, HANDLER_PRESS)
        }
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP)
        assertEquals(listOf("4 pointerdown", "4 pointerup"), events)
    }

    @Test fun theMixedMaskFromTheCoreSendsOneStreamAndOneClick() {
        // See a_tap_consumed_by_the_relay_still_carries_the_cards_pointer.
        mount(relay or HANDLER_POINTER)
        host.setHandlers(card, 1L, HANDLER_POINTER)
        BakePointerPassThrough.set(row, true)
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP)
        assertEquals(listOf("3 pointerdown", "3 pointerup", "3 press"), events)
    }

    @Test fun removingTheBadgeInPointerUpDropsTheTap() {
        mount(relay or HANDLER_POINTER)
        onUp = { card.removeView(badge) }
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP)
        assertEquals(listOf("3 pointerdown", "3 pointerup"), events)
    }

    @Test fun aCancellationOrSecondFingerEndsTheTap() {
        mount(relay)
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_CANCEL)
        send(MotionEvent.ACTION_DOWN)
        val pointers = Array(2) { i -> MotionEvent.PointerProperties().apply { id = i } }
        val points = Array(2) { i -> MotionEvent.PointerCoords().apply { x = 99f - i; y = 100f } }
        val event = MotionEvent.obtain(
            100L, 101L, MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            2, pointers, points, 0, 0, 1f, 1f, 0, 0, 0, 0,
        )
        try { page.dispatchTouchEvent(event) } finally { event.recycle() }
        send(MotionEvent.ACTION_UP)
        assertTrue(events.isEmpty())
    }

    private fun checkCardStartsListening(duringDown: Boolean) {
        mount(HANDLER_POINTER)
        card.removeView(row) // Only a plain card and its pointer-only child.
        assertFalse(card.isClickable)
        val listen = { host.setHandlers(card, 1L, HANDLER_PRESS) }
        if (duringDown) onDown = listen else onUp = listen
        send(MotionEvent.ACTION_DOWN)
        assertEquals("SETUP: listener after pointerdown", duringDown, card.isClickable)
        send(MotionEvent.ACTION_UP)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("SETUP: the card now listens", card.isClickable)
        assertEquals(listOf("3 pointerdown", "3 pointerup", "1 press"), events)
        assertEquals(listOf(0.0), presses)
    }

    @Test fun theCardGainsItsPressInTheChildsPointerDown() = checkCardStartsListening(true)

    @Test fun theCardGainsItsPressInTheChildsPointerUp() = checkCardStartsListening(false)

    private fun checkLateRelay(duringDown: Boolean) {
        mount(0)
        host.setHandlers(row, 2L, 0)
        val child = BakeView(activity)
        badge.addView(child)
        child.applyFrame(0, 0, badge.width, badge.height)
        host.setHandlers(child, 4L, HANDLER_POINTER)
        val listen = {
            host.setHandlers(row, 2L, HANDLER_PRESS)
            host.setHandlers(badge, 3L, relay)
        }
        if (duringDown) onDown = listen else onUp = listen
        send(MotionEvent.ACTION_DOWN)
        send(MotionEvent.ACTION_UP)
        assertTrue("SETUP: the badge became a relay", host.handlerBinding(3L)?.relaysPress == true)
        assertEquals(listOf("4 pointerdown", "4 pointerup"), events)
        onDown = {}
        onUp = {}
        events.clear()
        send(MotionEvent.ACTION_DOWN, start = 200L)
        send(MotionEvent.ACTION_UP, start = 200L)
        assertEquals(listOf("4 pointerdown", "4 pointerup", "3 press"), events)
        assertEquals(listOf(-201.0), presses)
    }

    @Test fun aRelayAddedInPointerDownWaitsForTheNextTouch() = checkLateRelay(true)

    @Test fun aRelayAddedInPointerUpWaitsForTheNextTouch() = checkLateRelay(false)

    @Test fun aSwitchInsideALiftedBadgeSendsOnlyTheSwitchPress() {
        mount(relay)
        val control = BakeControlView(activity)
        badge.addView(control)
        control.applyControl(BakeControlView.KIND_TOGGLE, "", false, false, 0.0)
        control.applyFrame(0, 0, badge.width, badge.height)
        host.setHandlers(control, 4L, HANDLER_CHANGE)
        val toggle = control.getChildAt(0) as android.widget.CompoundButton
        assertFalse(toggle.isChecked)
        send(MotionEvent.ACTION_DOWN, 30f)
        send(MotionEvent.ACTION_UP, 30f)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(toggle.isChecked)
        assertEquals(listOf("4 press", "4 input", "4 change"), events)
        assertEquals(listOf(1.0), presses)
    }
}
