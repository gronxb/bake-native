package com.bakenative

import android.view.Choreographer
import android.view.ViewTreeObserver

/**
 * Notices that something else moved [root]. A list, a sheet or a sliding screen moves it without a
 * layout and mostly without insets, so its place is compared before every drawn frame.
 *
 * For a root that only moved, that comparison starts a frame callback and does nothing else. The
 * callback waits for the rest of the root, tells the page once, and stops.
 *
 * If the host moved the root after a layout that read its insets, they are read again before the draw,
 * so no picture shows the insets of a place where the root never was. Another layout would not help:
 * such a host starts each one at the wrong place. The draw is never cancelled.
 */
internal class BakeRootPlaceWatch(private val root: BakeNativeRootView) :
    ViewTreeObserver.OnPreDrawListener, Choreographer.FrameCallback {
    val placement = BakeRootPlacement()
    private val pan = BakeImePan(root)
    private var watching = false

    /** Called when the root is attached. A destroyed root stays destroyed, so it has nothing to watch. */
    fun start() {
        if (watching || root.nativeHandle == 0L) return
        watching = true
        root.viewTreeObserver.addOnPreDrawListener(this)
    }

    /** Called when the root is detached, while it still has the observer of its window, and at its end. */
    fun stop() {
        placement.leaves()
        pan.stop()
        Choreographer.getInstance().removeFrameCallback(this)
        if (!watching) return
        watching = false
        val observer = root.viewTreeObserver
        if (observer.isAlive) observer.removeOnPreDrawListener(this)
    }

    override fun onPreDraw(): Boolean {
        pan.beforeDraw()
        if ((placement.moves && !placement.unchecked) || !placeMatters()) return true
        val place = root.laidOutPlaceInWindow()
        // Compose gives the first insets after the layout of the root, and scrolling lays nothing out. Bars that stay
        // new would be read again at every place.
        root.windowBars?.fresh = false
        if (placement.readsBeforeDraw(place)) {
            root.takeSafeAreaBeforeDraw(place)
            root.reportKeyboardAtRest()
        } else {
            look(place)
        }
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
