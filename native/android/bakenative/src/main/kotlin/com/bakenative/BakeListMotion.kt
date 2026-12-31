package com.bakenative

/**
 * Whose the scroll of a list is: the reader's, an animation that the app asked for, or the list's own while it lays
 * rows out again. RecyclerView reports all three in the same way.
 */
internal class BakeListMotion {
    /** From the drag of the reader to the end of its fling. */
    var isReaders = false
        private set

    /** An animation of the app runs. */
    var isApps = false
        private set

    /** The list itself moves its rows. Nobody scrolled. */
    var isOwn = false
        private set

    /** What [block] does to the offset is no scroll. Calls can be nested. */
    inline fun byItself(block: () -> Unit) {
        val before = isOwn
        isOwn = true
        try {
            block()
        } finally {
            isOwn = before
        }
    }

    fun readerDrags() {
        isReaders = true
        isApps = false
    }

    fun appAnimates() {
        isReaders = false
        isApps = true
    }

    /** The app has no animation any more. A scroll of the reader goes on. */
    fun appRests() {
        isApps = false
    }

    /** The list stands. True when a scroll of the reader ended there. */
    fun rests(): Boolean {
        val readerEnded = isReaders && !isOwn
        isReaders = false
        isApps = false
        return readerEnded
    }

    /** Whether the reader is where the list went now. [moved] is false for a report without a distance. */
    fun movesReader(moved: Boolean): Boolean = !isOwn && !isApps && (isReaders || moved)

    /** Whether JavaScript hears of it as a scroll. */
    fun isScroll(moved: Boolean): Boolean = !isOwn && (isReaders || moved || isApps)
}
