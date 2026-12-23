package com.bakenative

import androidx.recyclerview.widget.RecyclerView

/**
 * A list that goes on after the finger left. RecyclerView itself takes the touch that lands while
 * it settles, and drags with it from the first pixel. This knows when that is and whose scroll it was.
 */
internal class BakeListCoast(private val list: BakeRecyclerList) : BakeCoaster {
    private var coasting = false
    private var forward = true

    /** The touch that stopped the list. */
    var takesTouch = false
        private set
    override var dragsTouch = false
        private set

    override val coasts: Boolean
        get() {
            if (!coasting || list.scrollState != RecyclerView.SCROLL_STATE_SETTLING) return false
            val direction = if (forward) 1 else -1
            return list.canScrollVertically(direction) || list.canScrollHorizontally(direction)
        }

    fun start() {
        coasting = true
        takesTouch = false
        BakeCoasting.started(this)
    }

    /** Also where the view leaves the window: RecyclerView stops then. */
    fun end() {
        coasting = false
        takesTouch = false
        BakeCoasting.ended(this)
    }

    override fun stop() = list.stopScroll()

    override fun takeTouch() {
        takesTouch = true
        dragsTouch = false
    }

    override fun releaseTouch() {
        takesTouch = false
    }

    /** True once per touch that stopped the list: from here on the finger scrolls it. */
    fun scrolled(dx: Int, dy: Int): Boolean {
        forward = if (dy != 0) dy > 0 else dx > 0
        if (!takesTouch || dragsTouch || list.scrollState != RecyclerView.SCROLL_STATE_DRAGGING) return false
        dragsTouch = true
        return true
    }
}
