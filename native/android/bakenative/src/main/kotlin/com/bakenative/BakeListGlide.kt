package com.bakenative

import kotlin.math.abs

/**
 * Where a scroll with an animation starts: null from where the list is, or two viewports before a [goal] that is
 * farther away. RecyclerView binds every row that an animation passes, and JavaScript renders each one.
 */
internal fun farScrollStart(from: Float, goal: Float, viewport: Float): Float? {
    val far = 2 * viewport
    return when {
        viewport <= 0f || abs(goal - from) <= far -> null
        goal > from -> goal - far
        else -> goal + far
    }
}

/** What [BakeListGlide] needs of the list. */
internal interface BakeListMover {
    val offsetDp: Float
    val moves: Boolean
    fun jumpTo(offsetDp: Float)
    fun animateBy(distanceDp: Float)
}

/**
 * The scroll that the app asked for, and its goal. Rows get their own heights only when they are bound, and rows can
 * come and go, so the place of the goal is certain only when the list is there and the rows in view are measured.
 */
internal class BakeListGlide(private val metrics: BakeListMetrics, private val list: BakeListMover) {
    /** A row, [END], or [NONE]. */
    private var goal = NONE
    private var animations = 0
    val hasGoal: Boolean get() = goal != NONE

    /** To [row], or to [targetDp] with [NONE]. The end is a goal too: it moves with the heights of the rows. */
    fun start(targetDp: Float, row: Int, animated: Boolean) {
        goal = when {
            // A `stickyToBottom` list goes with its end by itself.
            metrics.isPinnedToBottom -> NONE
            row == NONE && targetDp > 0f && targetDp >= metrics.maxScrollDp() -> END
            else -> row
        }
        animations = if (animated) MOST_ANIMATIONS else 0
        go(targetDp)
    }

    fun stop() {
        goal = NONE
    }

    /** Rows came or went, maybe between here and the row. An animation goes on by an animation, a jump by a jump. */
    fun apply(rows: BakeListRows) {
        if (goal == END) stop()
        if (!hasGoal) return
        goal = rows.rowAfter(goal)
        if (!hasGoal) return
        if (list.moves) animateTo(goalDp()) else go(goalDp())
    }

    /** The number of rows is another one: the end of before is no longer one, and the row may be gone. */
    fun endOfBefore() {
        if (goal >= metrics.itemCount) stop()
    }

    /** The animation is over, or rows got their heights. A list whose rows never stop changing does not go on for ever. */
    fun settle() {
        if (!hasGoal || list.moves) return
        val target = goalDp()
        val left = abs(target - list.offsetDp)
        if (left > HEIGHT_EPSILON_DP) return go(target)
        // The end of the list was before the goal, and is not any more: the last pixel is no animation.
        if (left > metrics.pixelDp / 2 + 0.01f) list.jumpTo(target)
        endIfMeasured()
    }

    private fun go(targetDp: Float) {
        if (animations > 0) {
            animations--
            animateTo(targetDp)
        } else {
            list.jumpTo(targetDp)
        }
        endIfMeasured()
    }

    private fun animateTo(targetDp: Float) {
        var target = targetDp
        farScrollStart(list.offsetDp, target, metrics.viewportExtentDp)?.let { start ->
            list.jumpTo(start)
            // The rows there may have their own heights now.
            if (hasGoal) target = goalDp() else if (metrics.isPinnedToBottom) target = metrics.maxScrollDp()
        }
        list.animateBy(target - list.offsetDp)
    }

    /** Before that a commit follows with the heights, and calls [settle]. */
    private fun endIfMeasured() {
        if (hasGoal && !list.moves && metrics.hasHeightsAt(goalDp())) stop()
    }

    private fun goalDp(): Float = if (goal == END) metrics.maxScrollDp() else metrics.scrollOffsetForIndexDp(goal)

    companion object {
        /** Also what [BakeListRows.rowAfter] gives for a row that went. */
        const val NONE = -1
        const val END = Int.MAX_VALUE
        const val MOST_ANIMATIONS = 3
    }
}
