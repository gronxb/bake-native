package com.bakenative

/**
 * A reading of the keyboard that can mix what the system has now with what a window was told before. This is the only
 * place that knows of it: it counts after more layouts of the window that [ask] names, and one of those is on its way
 * for as long as it does not count. So the page is wrong for at most [needs] of them after the last change, and nothing
 * asks while nothing changes.
 */
internal class ImeQuestion {
    enum class Next { TELL, ASK, WAIT }

    private val seen = IntArray(4)
    private val asked = IntArray(4)
    private val told = IntArray(4)
    private var hasTold = false
    private var answers = 0

    /** The window that was asked has not been laid out since. */
    var isPending = false
        private set

    /** It is the one that is only asked when one answer is left. */
    val isLast: Boolean get() = window != null && window === last

    /** How many more layouts have to show the same numbers. 0: nothing is mixed in the last reading. */
    private var needs = 0

    /** Asked in place of the usual one when only one answer is left. */
    private var last: Any? = null

    /** The window that was asked for another layout. */
    var window: Any? = null
        private set
    val isOpen: Boolean get() = window != null

    /** False when a caller that saw no layout asked, so the page did not see the keyboard move. */
    var moves = true
        private set

    fun sure() {
        needs = 0
        last = null
    }

    fun unsure(needs: Int, a: Int, b: Int, c: Int, d: Int, last: Any? = null) {
        this.needs = needs
        this.last = last
        seen[0] = a
        seen[1] = b
        seen[2] = c
        seen[3] = d
    }

    /** [laidOut] is the window whose layout led to this reading, or null when none did. [ask] is the one to ask. */
    fun next(laidOut: Any?, ask: Any): Next {
        if (needs == 0) {
            hasTold = false
            return Next.TELL
        }
        if (hasTold && seen.contentEquals(told)) return Next.TELL
        if (laidOut == null) moves = false
        val isKnown = window === ask || window != null && window === last
        val isSame = isKnown && seen.contentEquals(asked)
        if (laidOut === window) isPending = false
        if (!isSame) {
            // Every change starts the count again, so a long drag does not use it up.
            if (!isKnown) isPending = false
            seen.copyInto(asked)
            answers = 0
        } else if (!isPending) {
            answers++
        }
        if (answers >= needs) {
            seen.copyInto(told)
            hasTold = true
            return Next.TELL
        }
        if (isPending) return Next.WAIT
        isPending = true
        window = last?.takeIf { answers == needs - 1 } ?: ask
        return Next.ASK
    }

    /** It has been told, or no answer can come. */
    fun close() {
        window = null
        answers = 0
        isPending = false
        moves = true
    }

    /** A window that has gone does not answer. True when it was asked: then somebody has to read again. */
    fun gone(window: Any): Boolean {
        val wasAsked = this.window === window
        if (wasAsked) close()
        return wasAsked
    }

    /** The windows are not watched any more. */
    fun forget() {
        close()
        hasTold = false
    }
}
