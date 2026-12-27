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
 * What the goal is comes from [BakeListGoalRule].
 */
internal class BakeListGlide(private val metrics: BakeListMetrics, private val list: BakeListMover) {
    /** A row, [LIST_GOAL_END] or [LIST_GOAL_NONE]. */
    private var goal = LIST_GOAL_NONE
    private var animations = 0
    val hasGoal: Boolean get() = goal != LIST_GOAL_NONE

    /** [request] is a row, [LIST_GOAL_END] or [LIST_GOAL_OFFSET], and [targetDp] is where that is now. */
    fun start(request: Int, targetDp: Float, animated: Boolean) {
        aim(request, targetDp)
        animations = if (animated) MOST_ANIMATIONS else 0
        go(targetDp)
    }

    /** The same, and the list goes there by itself. Call [arrived] when it has. */
    fun aim(request: Int, targetDp: Float) {
        val next = BakeListGoalRule.core.start(request, metrics.stickyToBottom, targetDp, metrics.maxScrollDp())
        // A `stickyToBottom` list goes with its end by itself.
        goal = if (next == LIST_GOAL_PINNED) LIST_GOAL_NONE else next
        animations = 0
    }

    fun arrived() = endIfOver()

    fun stop() {
        goal = LIST_GOAL_NONE
    }

    /** Rows came or went, maybe between here and the row. */
    fun apply(rows: BakeListRows) {
        take(rows)
        goOn()
    }

    /** The goal is another row now. */
    fun take(rows: BakeListRows) {
        if (!hasGoal) return
        val staysAtStart = rows.atStart && !list.moves && metrics.viewportExtentDp > 0f
        goal = BakeListGoalRule.core.afterRows(goal, rows.edits, metrics.itemCount, staysAtStart)
    }

    /** An animation goes on by an animation, a jump by a jump. */
    fun goOn() {
        if (!hasGoal) return
        val target = goalDp()
        metrics.goesOnTo(target)
        if (list.moves) animateTo(target) else go(target)
    }

    /** Only the number of rows is another one: the end of before is no longer one, and the row may be gone. */
    fun countChanged() {
        if (hasGoal) goal = BakeListGoalRule.core.afterRows(goal, NO_EDITS, metrics.itemCount, false)
    }

    /** Before the layout with the new size. A list that has its first one starts at the goal. */
    fun resized() {
        if (!hasGoal || list.moves) return
        val target = goalDp()
        metrics.goesOnTo(target)
        metrics.currentScrollOffsetDp = target
    }

    /** Where a layout with new heights puts the list at once, so that [settle] needs no second one. `NaN` without a jump. */
    fun jumpsTo(): Float {
        if (!hasGoal || list.moves || animations > 0) return Float.NaN
        val target = goalDp()
        metrics.goesOnTo(target)
        return target
    }

    /** The animation is over, or rows got their heights. A list whose rows never stop changing does not go on for ever. */
    fun settle() {
        if (!hasGoal || list.moves) return
        val target = goalDp()
        metrics.goesOnTo(target)
        val left = abs(target - list.offsetDp)
        if (left > HEIGHT_EPSILON_DP) return go(target)
        // The end of the list was before the goal, and is not any more: the last pixel is no animation.
        if (left > metrics.pixelDp / 2 + 0.01f) list.jumpTo(target)
        endIfOver()
    }

    private fun go(targetDp: Float) {
        if (animations > 0) {
            animations--
            animateTo(targetDp)
        } else {
            list.jumpTo(targetDp)
        }
        endIfOver()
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

    /** Before that a commit follows with the heights or the size, and calls [settle]. */
    private fun endIfOver() {
        if (!hasGoal || list.moves) return
        val measured = metrics.hasHeightsAt(goalDp())
        if (BakeListGoalRule.core.isOver(goal, false, metrics.viewportExtentDp, measured)) stop()
    }

    private fun goalDp(): Float = metrics.offsetOf(goal)

    private companion object {
        const val MOST_ANIMATIONS = 3
        val NO_EDITS = IntArray(0)
    }
}
