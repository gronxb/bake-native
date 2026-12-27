package com.bakenative

import android.os.Handler
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup

private const val STEP_WAKE = 5

// DocCore::touch_step: the facts, from bit 4 of the step on, and the flags it returns.
private const val FACT_MOUSE = 1 shl 4
private const val FACT_STOPPED_SCROLL = 1 shl 5
private const val FACT_HOST_SCROLLS = 1 shl 6
private const val FLAG_COMMIT = 1
private const val FLAG_WANTED = 2
private const val FLAG_PRESSOUT = 4
private const val FLAG_PRESSIN = 8
private const val FLAG_PRESSOUTSIDE = 16

/** `DocCore::touch_step`. An interface, so that no argument is boxed. */
internal fun interface BakeTouchStep {
    fun run(xDp: Float, yDp: Float, step: Int, timeMs: Long): Int
}

/**
 * What a touch means for one root. The core decides when a press shows. This tells it the time and
 * the facts, sets the one wake-up it asks for, commits, and then sends the press events.
 *
 * A touch that stops a coasting scroll belongs to that scroll, as in Android's own scroll views, so
 * no view gets it. It is still a pointer on the page, so this sends its pointer events.
 */
internal class BakeTouchStream(
    private val host: BakeViewHost,
    private val handler: Handler,
    private val step: BakeTouchStep,
    private val commitNow: () -> Unit,
) {
    private var facts = 0
    private var now = 0L
    private var downTime = 0L
    private var flags = 0

    // Where the finger went down, for the press events.
    private var container: ViewGroup? = null
    private var downX = 0f
    private var downY = 0f

    private var coaster: BakeCoaster? = null
    private var pointerNode = 0L

    /** A finger is down in this root, on its page or in one of its dialogs. */
    var touching = false
        private set

    private var wakeSet = false
    private val wake = Runnable {
        wakeSet = false
        now = SystemClock.uptimeMillis()
        run(0f, 0f, STEP_WAKE)
        commit()
        tell()
    }

    /** [BakeActivePress] calls this for every change of the press. True: this root has to keep the touch. */
    fun update(xDp: Float, yDp: Float, surface: BakePressSurface?): Boolean {
        val code = surface?.code ?: 0
        val lands = code in 1..3
        run(xDp, yDp, if (lands) code or facts else code)
        return flags and (if (lands) FLAG_COMMIT or FLAG_WANTED else FLAG_COMMIT) != 0
    }

    private fun run(xDp: Float, yDp: Float, code: Int) {
        val result = step.run(xDp, yDp, code, now)
        flags = result and 0xff
        val delay = result shr 8
        if (wakeSet) handler.removeCallbacks(wake)
        wakeSet = delay > 0
        if (wakeSet) handler.postAtTime(wake, now + delay)
    }

    fun commit() {
        if (flags and FLAG_COMMIT != 0) commitNow()
    }

    /** Sends the events of the last step to node 0: the core kept their target. */
    fun tell() {
        val sent = flags
        flags = 0
        if (sent and (FLAG_PRESSOUT or FLAG_PRESSIN or FLAG_PRESSOUTSIDE) == 0) return
        val heldMs = (now - downTime).toDouble()
        if (sent and FLAG_PRESSOUT != 0) host.onDispatchEvent(0L, "pressout", heldMs, point(buttons = 0))
        if (sent and FLAG_PRESSIN != 0) host.onDispatchEvent(0L, "pressin", heldMs, point(buttons = 1))
        if (sent and FLAG_PRESSOUTSIDE != 0) host.onDispatchEvent(0L, "pressoutside", 0.0, null)
    }

    private fun point(buttons: Int): Any? {
        val container = container ?: return null
        host.readPointerClientDp(container, downX, downY, readOrigin = true)
        val (scrollX, scrollY) = host.rootScrollProvider?.invoke() ?: (0 to 0)
        return buildPointerEventPayload(
            pointerId = 0,
            clientXDp = host.pointerClientDpScratch[0],
            clientYDp = host.pointerClientDpScratch[1],
            scrollXPx = scrollX,
            scrollYPx = scrollY,
            density = host.density,
            buttons = buttons,
            pointerType = if (facts and FACT_MOUSE != 0) "mouse" else "touch",
            eventTimeMs = now,
        )
    }

    /** Before the views and the press see [ev], whose coordinates are those of [container]. */
    fun before(container: ViewGroup, ev: MotionEvent) {
        now = ev.eventTime
        if (ev.actionMasked != MotionEvent.ACTION_DOWN) return
        release()
        this.container = container
        downTime = ev.downTime
        // Use the same contact time carried by every subsequent MotionEvent,
        // including a down delivered later than the start of the gesture.
        now = downTime
        downX = ev.x
        downY = ev.y
        val mouse = ev.getToolType(0) == MotionEvent.TOOL_TYPE_MOUSE
        val stopped = if (mouse) null else BakeCoasting.under(container, ev.x, ev.y)
        coaster = stopped
        host.stoppedScrollDownTime = if (stopped != null) ev.downTime else Long.MIN_VALUE
        facts = when {
            mouse -> FACT_MOUSE
            stopped != null -> FACT_STOPPED_SCROLL
            scrollsInHost(container) -> FACT_HOST_SCROLLS
            else -> 0
        }
        if (stopped != null) {
            pointerNode = host.pointerNodeAt(container, ev.x, ev.y)
            stopped.takeTouch()
        }
    }

    /** After the views saw [ev]. Without a taker Android sends nothing after the first event. */
    fun after(container: ViewGroup, ev: MotionEvent, taken: Boolean) {
        val ends = ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL
        if (ends) touching = false else if (ev.actionMasked == MotionEvent.ACTION_DOWN) touching = taken
        val coaster = coaster ?: return
        if (pointerNode != 0L) {
            if (ev.actionMasked == MotionEvent.ACTION_MOVE && coaster.dragsTouch) {
                val cancel = MotionEvent.obtain(ev)
                cancel.action = MotionEvent.ACTION_CANCEL
                try { host.dispatchPointerTouchEvent(container, cancel, pointerNode) } finally { cancel.recycle() }
                pointerNode = 0L
            } else {
                host.dispatchPointerTouchEvent(container, ev, pointerNode)
            }
        }
        if (ends) release()
    }

    private fun release() {
        coaster?.releaseTouch()
        coaster = null
        pointerNode = 0L
    }

    /** The document goes away: no wake-up and no event may follow. */
    fun close() {
        handler.removeCallbacks(wake)
        wakeSet = false
        flags = 0
        touching = false
        release()
        container = null
    }
}

/** Whether the touch of [ev] stopped a coasting scroll. It moves no focus and hides no keyboard. */
internal fun BakeViewHost.stoppedScroll(ev: MotionEvent): Boolean = stoppedScrollDownTime == ev.downTime

/** The node with pointer handlers nearest above the topmost view at `(x, y)`, or 0. */
internal fun BakeViewHost.pointerNodeAt(container: ViewGroup, x: Float, y: Float): Long =
    hitTestMatchingView(container, x, y) { pointerViews.containsKey(it) }?.let { viewNodePtrs[it] } ?: 0L
