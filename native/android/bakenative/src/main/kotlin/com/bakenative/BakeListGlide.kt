package com.bakenative

import kotlin.math.abs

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
        if (list.moves) list.animateBy(goalDp() - list.offsetDp) else go(goalDp())
    }

    /** The number of rows is another one: the end of before is no longer one, and the row may be gone. */
    fun endOfBefore() {
        if (goal >= metrics.itemCount) stop()
    }

    /** The animation is over, or rows got their heights. A list whose rows never stop changing does not go on for ever. */
    fun settle() {
        if (!hasGoal || list.moves) return
        val target = goalDp()
        if (abs(target - list.offsetDp) > HEIGHT_EPSILON_DP) go(target) else endIfMeasured()
    }

    private fun go(targetDp: Float) {
        if (animations > 0) {
            animations--
            list.animateBy(targetDp - list.offsetDp)
        } else {
            list.jumpTo(targetDp)
        }
        endIfMeasured()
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
