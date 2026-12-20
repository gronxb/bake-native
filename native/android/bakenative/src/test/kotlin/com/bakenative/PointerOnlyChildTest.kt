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
import org.robolectric.Shadows.shadowOf
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PointerOnlyChildTest {
    @Test
    fun tappingPointerOnlyChildFiresChildPointerEventsAndNearestPressableAncestorPress() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createPointerTestHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val grandparent = BakeView(activity)
        val parent = BakeView(activity)
        val wrapper = BakeView(activity)
        val child = BakeView(activity)
        wrapper.addView(child)
        parent.addView(wrapper)
        grandparent.addView(parent)
        docRoot.addView(grandparent)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        grandparent.applyFrame(0, 0, 600, 600)
        parent.applyFrame(20, 20, 420, 220)
        wrapper.applyFrame(10, 10, 310, 150)
        child.applyFrame(10, 10, 210, 110)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(grandparent, 10L, HANDLER_PRESS)
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        var time = 1000L
        fun dispatch(action: Int, x: Float, y: Float, downTime: Long = time, eventTime: Long = time) {
            val ev = MotionEvent.obtain(downTime, eventTime, action, x + loc[0], y + loc[1], 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }

        // 1. Clean tap (with tiny jitter inside touch slop) fires child pointerdown/pointerup AND parent press.
        val cx = 100f
        val cy = 90f
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_MOVE, cx + 2f, cy + 2f, downTime = time, eventTime = time + 10)
        dispatch(MotionEvent.ACTION_UP, cx + 2f, cy + 2f, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointermove", 30L to "pointerup", 20L to "press"),
            events,
        )

        // 2. Re-applying setHandlers mid-gesture (e.g. React state update on pointerdown) preserves tap forwarding.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        host.setHandlers(child, 30L, HANDLER_POINTER)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup", 20L to "press"),
            events,
        )

        // 3. Removing HANDLER_PRESS from parent falls through to grandparent.
        events.clear()
        host.setHandlers(parent, 20L, 0)
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup", 10L to "press"),
            events,
        )

        // 4. Child with BOTH HANDLER_POINTER and HANDLER_PRESS fires press only on child (no duplicate ancestor press).
        events.clear()
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER or HANDLER_PRESS)
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup", 30L to "press"),
            events,
        )

        // 5. Disabled clickable parent blocks press and does not fall through to grandparent.
        events.clear()
        host.setHandlers(child, 30L, HANDLER_POINTER)
        parent.isEnabled = false
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup"),
            events,
        )
    }

    @Test
    fun draggingOrCancellingPointerOnlyChildDoesNotFireParentPress() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createPointerTestHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val parent = BakeView(activity)
        val child = BakeView(activity)
        parent.addView(child)
        docRoot.addView(parent)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        parent.applyFrame(20, 20, 420, 220)
        child.applyFrame(10, 10, 310, 160)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        val slop = android.view.ViewConfiguration.get(activity).scaledTouchSlop.toFloat()
        var time = 2000L
        fun dispatch(action: Int, x: Float, y: Float, downTime: Long = time, eventTime: Long = time) {
            val ev = MotionEvent.obtain(downTime, eventTime, action, x + loc[0], y + loc[1], 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }

        val cx = 100f
        val cy = 90f

        // 1. Drag beyond touch slop (even returning to the start point) must NOT fire parent press.
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_MOVE, cx + slop + 20f, cy, downTime = time, eventTime = time + 16)
        dispatch(MotionEvent.ACTION_MOVE, cx, cy, downTime = time, eventTime = time + 32)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 48)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(events.any { it == (30L to "pointerdown") })
        assertTrue(events.any { it == (30L to "pointermove") })
        assertTrue(events.any { it == (30L to "pointerup") })
        assertFalse("drag past touch slop must not fire parent press", events.any { it.second == "press" })

        // 2. ACTION_CANCEL (pointercancel) must NOT fire parent press.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_CANCEL, cx, cy, downTime = time, eventTime = time + 16)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointercancel"), events)

        // 3. Multi-touch (second finger down) must NOT fire parent press.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        val props2 = arrayOf(
            MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_FINGER },
            MotionEvent.PointerProperties().apply { id = 1; toolType = MotionEvent.TOOL_TYPE_FINGER },
        )
        val coords2 = arrayOf(
            MotionEvent.PointerCoords().apply { x = cx + loc[0]; y = cy + loc[1]; pressure = 1f; size = 1f },
            MotionEvent.PointerCoords().apply { x = cx + 20f + loc[0]; y = cy + loc[1]; pressure = 1f; size = 1f },
        )
        val pointerDown = MotionEvent.obtain(
            time, time + 10, MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            2, props2, coords2, 0, 0, 1f, 1f, 0, 0, 0, 0,
        )
        pointerDown.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
        try {
            rootContainer.dispatchTouchEvent(pointerDown)
        } finally {
            pointerDown.recycle()
        }
        val pointerUp = MotionEvent.obtain(
            time, time + 20, MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            2, props2, coords2, 0, 0, 1f, 1f, 0, 0, 0, 0,
        )
        pointerUp.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
        try {
            rootContainer.dispatchTouchEvent(pointerUp)
        } finally {
            pointerUp.recycle()
        }
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 30)
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse("multi-touch must not fire parent press", events.any { it.second == "press" })

        // 4. Scroll container intercepting a vertical drag cancels the pointer-only child without firing parent press.
        events.clear()
        docRoot.applyFrame(0, 0, 1080, 5000)
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_MOVE, cx, cy - slop - 40f, downTime = time, eventTime = time + 16)
        dispatch(MotionEvent.ACTION_UP, cx, cy - slop - 40f, downTime = time, eventTime = time + 32)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(events.any { it == (30L to "pointerdown") })
        assertTrue(events.any { it == (30L to "pointercancel") })
        assertFalse("scroll intercept must not fire parent press", events.any { it.second == "press" })

        // 5. Non-primary button (e.g. stylus/secondary button) must NOT fire parent press.
        events.clear()
        pageScroll.scrollToDp(0f, 0f, animated = false)
        docRoot.applyFrame(0, 0, 1080, 2400)
        time += 200
        val btnProps = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS })
        val btnCoords = arrayOf(MotionEvent.PointerCoords().apply { x = cx + loc[0]; y = cy + loc[1]; pressure = 1f; size = 1f })
        for ((action, t, btn) in listOf(
            Triple(MotionEvent.ACTION_DOWN, time, MotionEvent.BUTTON_STYLUS_PRIMARY),
            Triple(MotionEvent.ACTION_UP, time + 20, 0),
        )) {
            val ev = MotionEvent.obtain(time, t, action, 1, btnProps, btnCoords, 0, btn, 1f, 1f, 0, 0, 0, 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointerup"), events)
    }

    @Test
    fun pointerOnlyChildLiftBoundsRequireLiftInsideChildOrPressableAncestor() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createPointerTestHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val parent = BakeView(activity)
        val child = BakeView(activity)
        parent.addView(child)
        docRoot.addView(parent)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        // Parent occupies [100, 300) x [100, 200); small child sits flush at parent's left edge [0, 8) x [0, 8).
        parent.applyFrame(100, 100, 300, 200)
        child.applyFrame(0, 0, 8, 8)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        var time = 3000L
        fun dispatch(action: Int, x: Float, y: Float, downTime: Long = time, eventTime: Long = time) {
            val ev = MotionEvent.obtain(downTime, eventTime, action, x + loc[0], y + loc[1], 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }

        // (a) Lifting outside BOTH child and parent (at x=97, 5px left of down=102 -> within touchSlopPx)
        // must NOT fire parent press.
        dispatch(MotionEvent.ACTION_DOWN, 102f, 104f, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, 97f, 104f, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointerup"), events)

        // (b) Jittering slightly off the small child onto parent (x=106 -> 111, 5px right -> outside child [0,8),
        // inside parent [0,200), and within touchSlopPx) DOES fire parent press.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, 106f, 104f, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, 111f, 104f, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointerup", 20L to "press"), events)
    }

    @Test
    fun pointerOnlyChildRespectsModalAndBakeHostBoundariesAndPointerUpMutations() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        var onPointerUpHook: (() -> Unit)? = null
        val host = createPointerTestHost(activity) { node, type, _, _ ->
            events.add(node to type)
            if (type == "pointerup") onPointerUpHook?.invoke()
        }

        val hostOuter = FrameLayout(activity)
        var hostOuterClicks = 0
        hostOuter.isClickable = true
        hostOuter.setOnClickListener { hostOuterClicks++ }

        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val behindModal = BakeView(activity)
        val modal = BakeModalView(activity)
        val modalChild = BakeView(activity)
        val pageChild = BakeView(activity)

        modal.addView(modalChild)
        behindModal.addView(modal)
        docRoot.addView(behindModal)
        docRoot.addView(pageChild)
        pageScroll.addView(docRoot)
        hostOuter.addView(pageScroll)
        activity.setContentView(hostOuter)

        hostOuter.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        behindModal.applyFrame(0, 0, 400, 300)
        modal.applyFrame(0, 0, 300, 200)
        modalChild.applyFrame(10, 10, 150, 110)
        pageChild.applyFrame(0, 400, 200, 500)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(behindModal, 40L, HANDLER_PRESS)
        host.setHandlers(modal, 50L, HANDLER_PRESS)
        host.setHandlers(modalChild, 60L, HANDLER_POINTER)
        host.setHandlers(pageChild, 70L, HANDLER_POINTER)

        val loc = IntArray(2)
        hostOuter.getLocationOnScreen(loc)
        var time = 4000L
        fun tap(x: Float, y: Float) {
            time += 200
            for ((action, t) in listOf(MotionEvent.ACTION_DOWN to time, MotionEvent.ACTION_UP to time + 20)) {
                val ev = MotionEvent.obtain(time, t, action, x + loc[0], y + loc[1], 0)
                ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
                try {
                    hostOuter.dispatchTouchEvent(ev)
                } finally {
                    ev.recycle()
                }
            }
            shadowOf(Looper.getMainLooper()).idle()
        }

        // (a) Clickable BakeModalView fires when its pointer-only child is tapped.
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup", 50L to "press"), events)

        // (b) Non-clickable unhoisted BakeModalView blocks clicks from escaping to behindModal.
        events.clear()
        host.setHandlers(modal, 50L, 0)
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup"), events)

        // (c) Clickable non-BakeNative host FrameLayout outside BakeNative is NEVER invoked (even without rootViewProvider).
        events.clear()
        tap(50f, 450f)
        assertEquals(listOf(70L to "pointerdown", 70L to "pointerup"), events)
        assertEquals(0, hostOuterClicks)

        events.clear()
        host.rootViewProvider = null
        tap(50f, 450f)
        assertEquals(listOf(70L to "pointerdown", 70L to "pointerup"), events)
        assertEquals(0, hostOuterClicks)

        // (d) Synchronous onPointerUp mutations (hiding, detaching, or making child clickable) suppress ancestor press.
        host.rootViewProvider = { pageScroll }
        host.setHandlers(modal, 50L, HANDLER_PRESS)

        events.clear()
        onPointerUpHook = { modalChild.visibility = android.view.View.GONE }
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup"), events)
        modalChild.visibility = android.view.View.VISIBLE

        events.clear()
        onPointerUpHook = { host.setHandlers(modalChild, 60L, HANDLER_POINTER or HANDLER_PRESS) }
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup"), events)
        host.setHandlers(modalChild, 60L, HANDLER_POINTER)

        events.clear()
        onPointerUpHook = { modal.removeView(modalChild) }
        tap(50f, 50f)
        assertTrue(events.any { it == (60L to "pointerdown") })
        assertTrue(events.any { it == (60L to "pointerup") })
        assertFalse("detaching child during pointerup must not fire ancestor press", events.any { it.second == "press" })
        onPointerUpHook = null
    }
}
