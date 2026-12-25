package com.bakenative

import android.view.Choreographer
import android.view.View

/**
 * Follows the pan of the window ([windowPanPx]) while the keyboard is open. Nothing says that it moves, but each step of it
 * is drawn, so it is compared before each drawn frame. A step only moves what stands on the keyboard. The page hears of
 * it once, when the pan rests.
 *
 * Android works the pan out again after a layout or a new focus, not after a scroll. So once a field that
 * was scrolled rests, the window is laid out once: else the scroll and the pan would both lift it.
 */
internal class BakeImePan(private val root: BakeNativeRootView) : Choreographer.FrameCallback {
    private var pageWaits = false
    private var field: View? = null
    private var restedAt = 0L
    private var lastPlace = 0L
    private var isScrolling = false

    fun beforeDraw() {
        if (root.imeBottomInsetPx <= 0) return stop()
        followField()
        val state = root.imeState
        // A movement of the keyboard takes the pan along in each of its frames.
        if (!state.toldOpen || state.imeInsetsGate.isAnimating || state.movement.motion?.isRunning == true) return
        val panPx = root.imePanPx()
        if (panPx != state.toldPanPx) {
            if (root.tellPan(panPx)) pageWaits = true
        } else if (pageWaits) {
            pageWaits = false
            root.sendHostEventValue(KEYBOARD_EVENT, null)
        }
    }

    fun stop() {
        pageWaits = false
        field = null
        if (isScrolling) Choreographer.getInstance().removeFrameCallback(this)
        isScrolling = false
    }

    private fun followField() {
        if (isScrolling) return
        val focused = if (root.windowPanPx(root.imeState.overlapLoc) == 0) null else root.rootView.findFocus()
        if (focused !== field) {
            field = focused
            restedAt = focused?.laidOutPlaceInWindow() ?: 0L
        }
        val place = focused?.laidOutPlaceInWindow() ?: return
        if (place == restedAt) return
        isScrolling = true
        // A fling moves it while the frame is drawn, after the callback. So the first callback only looks.
        lastPlace = BakeRootPlacement.NOWHERE
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun doFrame(frameTimeNanos: Long) {
        val place = field?.laidOutPlaceInWindow() ?: return stop()
        if (place != lastPlace) {
            lastPlace = place
            Choreographer.getInstance().postFrameCallback(this)
            return
        }
        isScrolling = false
        restedAt = place
        root.rootView.requestLayout()
    }
}
