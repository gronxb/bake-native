package com.bakenative

/** A place in the window, px, in one number, so that comparing it in every frame allocates nothing. */
internal fun placeOf(x: Int, y: Int): Long = (x.toLong() shl 32) or (y.toLong() and 0xffffffffL)

internal fun xOf(place: Long): Int = (place shr 32).toInt()

internal fun yOf(place: Long): Int = place.toInt()

/**
 * Tells a root that something else moves (a list, a sheet, a sliding screen) from one that rests.
 *
 * The first place, a new size and new bars are read at once, and checked before that frame is drawn. A
 * root of which only the place changed moves until it has the same place in two frames in a row.
 */
internal class BakeRootPlacement {
    private var place = NOWHERE
    private var lastFrame = NOWHERE
    private var width = 0
    private var height = 0
    private var windowWidth = 0
    private var windowHeight = 0

    /** The place was read since the last drawn frame, so the host may have moved the root after it. */
    var unchecked = false
        private set

    /**
     * The host moved the root after a layout before, so the place in a layout says nothing. The bars are
     * read only before the draw then. A sheet that is resized in every frame would commit twice in each.
     */
    private var movesAfterLayout = false
    var moves = false
        private set

    /**
     * Whether the bars over the root are read now. If not, [unchecked] tells whether they are read before
     * the draw. A movement goes on: its end is read once more.
     */
    fun readsAtOnce(
        place: Long, width: Int, height: Int, windowWidth: Int, windowHeight: Int, newBars: Boolean,
    ): Boolean {
        val sameSize = width == this.width && height == this.height &&
            windowWidth == this.windowWidth && windowHeight == this.windowHeight
        if (this.place != NOWHERE && sameSize && !newBars) return false
        this.place = place
        this.width = width
        this.height = height
        this.windowWidth = windowWidth
        this.windowHeight = windowHeight
        unchecked = true
        return !movesAfterLayout
    }

    /**
     * Asked before a frame is drawn at [place]: whether the bars are read now, because its layout read
     * them at another place or not at all. A Material sheet is laid out at the top of its window, then
     * moved in the same layout.
     */
    fun readsBeforeDraw(place: Long): Boolean {
        if (!unchecked) return false
        unchecked = false
        if (place != this.place) movesAfterLayout = true
        this.place = place
        return movesAfterLayout
    }

    /** True once, when a root that rested is at another [place]. A root without a first place never moves. */
    fun startsToMove(place: Long): Boolean {
        if (moves || unchecked || place == this.place || this.place == NOWHERE) return false
        moves = true
        lastFrame = NOWHERE
        return true
    }

    /** Asked once in every frame of a movement: whether it ended at [place]. */
    fun comesToRest(place: Long): Boolean {
        if (place != lastFrame) {
            lastFrame = place
            return false
        }
        this.place = place
        moves = false
        return true
    }

    fun restsAt(place: Long): Boolean = !moves && place == this.place

    /**
     * The root left the window, which ends a movement. Where it comes back is a new place for it, also
     * when the numbers are the same: it keeps its page and takes its bars when it rests there.
     */
    fun leaves() {
        // What no frame has shown is a first place again.
        if (place != NOWHERE) place = if (unchecked) NOWHERE else LEFT
        moves = false
        unchecked = false
        movesAfterLayout = false
        lastFrame = NOWHERE
    }

    private companion object {
        const val NOWHERE = Long.MIN_VALUE

        /** Differs from every real place, and from none. */
        const val LEFT = Long.MIN_VALUE + 1
    }
}

/**
 * The insets (top, right, bottom, left) of a root that rests after a movement. A side takes what now
 * covers it ([coveredPx]) only if that edge of the root lies on the edge of the window. A side that no
 * longer touches its bar gives its space back. Every other side keeps [heldPx]: a card that stops half
 * under a bar is scrolled content, and its page does not change with the place where the finger stops.
 *
 * A root exactly as tall as the window that ends below it is taken for a sheet: a Material sheet at full
 * height starts right below the status bar. The navigation bar covers it wherever it stops. A taller root is
 * a page in a scroll view. Limit: a page of exactly the window's height in a scroll view counts as a sheet, so
 * one that starts below the window is laid out once more at its first stop.
 */
internal fun safeAreaAtRestPx(
    coveredPx: IntArray, heldPx: IntArray,
    left: Int, top: Int, width: Int, height: Int, windowWidth: Int, windowHeight: Int,
): IntArray {
    fun side(index: Int, onEdge: Boolean) =
        if (onEdge || coveredPx[index] == 0) coveredPx[index] else heldPx[index]
    return intArrayOf(
        side(0, top == 0),
        side(1, left + width == windowWidth),
        side(2, top + height == windowHeight || (height == windowHeight && top + height > windowHeight)),
        side(3, left == 0),
    )
}
