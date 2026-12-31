package com.bakenative

import android.view.View
import android.view.ViewGroup

/** A view of ours that scrolls and goes on after the finger left. */
internal interface BakeCoaster {
    /**
     * It still moves from a finger. False for a scroll the page animates, and false at the end of
     * the content, where the speed that is left moves nothing.
     */
    val coasts: Boolean

    fun stop()

    /** The touch that is about to land stops it: take that touch, so no view inside gets it. */
    fun takeTouch()

    /** That touch ended, also if a view above took it and this never saw it. */
    fun releaseTouch()

    /** The touch it took scrolls now. */
    val dragsTouch: Boolean
}

/** The views that coast, on the main thread. Nearly always empty, so a touch costs one check. */
internal object BakeCoasting {
    private val moving = ArrayList<BakeCoaster>()

    /** Something moves, in whichever root. */
    val any: Boolean get() = moving.any { it.coasts }

    fun started(coaster: BakeCoaster) {
        if (coaster !in moving) moving.add(coaster)
    }

    fun ended(coaster: BakeCoaster) {
        moving.remove(coaster)
    }

    /**
     * The outermost view that coasts under the finger at `(x, y)` in [container], or null. Those
     * inside it never see the touch, so they stop here.
     */
    fun under(container: ViewGroup, x: Float, y: Float): BakeCoaster? {
        if (moving.isEmpty()) return null
        var found: BakeCoaster? = null
        var view = hitTestDeepestView(container, x, y)
        while (view != null) {
            val coaster = when (view) {
                is BakeScroll -> view.coaster
                is BakeRecyclerList -> view.coast
                else -> null
            }
            if (coaster != null && coaster in moving && coaster.coasts) {
                found?.stop()
                found = coaster
            }
            if (view === container) break
            view = view.parent as? View
        }
        return found
    }
}

/** Whether a scroll view of the app around [view] can scroll. */
internal fun scrollsInHost(view: View): Boolean {
    var parent = view.parent as? View
    while (parent != null) {
        if (parent.canScrollVertically(1) || parent.canScrollVertically(-1) ||
            parent.canScrollHorizontally(1) || parent.canScrollHorizontally(-1)
        ) {
            return true
        }
        parent = parent.parent as? View
    }
    return false
}
