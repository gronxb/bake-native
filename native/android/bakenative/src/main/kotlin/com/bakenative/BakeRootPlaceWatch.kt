package com.bakenative

import android.view.Choreographer
import android.view.ViewTreeObserver

/**
 * Notices that something else moved [root]. A list, a sheet or a sliding screen moves it without a
 * layout and mostly without insets, so its place is compared before every drawn frame.
 *
 * That comparison only starts a frame callback: it never commits, never lays out and never cancels
 * the draw. The callback waits for the rest of the root, tells the page once, and stops.
 */
internal class BakeRootPlaceWatch(private val root: BakeNativeRootView) :
    ViewTreeObserver.OnPreDrawListener, Choreographer.FrameCallback {
    val placement = BakeRootPlacement()
    private var watching = false

    /** Called when the root is attached. A destroyed root stays destroyed, so it has nothing to watch. */
    fun start() {
        if (watching || root.nativeHandle == 0L) return
        watching = true
        root.viewTreeObserver.addOnPreDrawListener(this)
    }

    /** Called when the root is detached, while it still has the observer of its window, and at its end. */
    fun stop() {
        Choreographer.getInstance().removeFrameCallback(this)
        if (!watching) return
        watching = false
        val observer = root.viewTreeObserver
        if (observer.isAlive) observer.removeOnPreDrawListener(this)
    }

    override fun onPreDraw(): Boolean {
        if (!placement.moves && placeMatters()) look(root.laidOutPlaceInWindow())
        return true
    }

    /** Waits for the rest of the root if [place] is a new one. */
    fun look(place: Long) {
        if (watching && placement.startsToMove(place)) Choreographer.getInstance().postFrameCallback(this)
    }

    /** A place it had while it was hidden is noticed in the first frame that shows it. */
    private fun placeMatters() = root.devState.visibilityTracker.currentState == "visible" &&
        (root.windowBars?.none == false || root.imeBottomInsetPx > 0)

    override fun doFrame(frameTimeNanos: Long) {
        if (!watching) return
        val place = root.laidOutPlaceInWindow()
        if (!placement.comesToRest(place)) {
            Choreographer.getInstance().postFrameCallback(this)
            return
        }
        root.takeSafeAreaAtRest(place)
        root.reportKeyboardAtRest()
    }
}
