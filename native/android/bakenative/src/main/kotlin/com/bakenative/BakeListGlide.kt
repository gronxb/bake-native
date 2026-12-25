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
 * The animated scroll that the app asked for, and its goal. The rows on its way get their own heights only when
 * they are bound, and rows can come and go, so the place of the goal is certain only when the list is there.
 */
internal class BakeListGlide(private val metrics: BakeListMetrics, private val list: BakeListMover) {
    /** A row, [END], or [NONE]. */
    private var goal = NONE
    private var animations = 0
    val hasGoal: Boolean get() = goal != NONE

    /** To [row], or to [targetDp] with [NONE]. The end is a goal too: it moves with the heights of the rows. */
    fun start(targetDp: Float, row: Int) {
        goal = when {
            // A `stickyToBottom` list goes with its end by itself: at once if a row near it gets a new height.
            metrics.pinned -> NONE
            row == NONE && targetDp >= metrics.maxScrollDp() -> END
            else -> row
        }
        animations = MOST_ANIMATIONS
        animateTo(targetDp)
    }

    fun stop() {
        goal = NONE
    }

    /** Rows came or went, maybe between here and the goal. */
    fun apply(rows: BakeListRows) {
        if (goal in 0 until END) goal = rows.rowAfter(goal)
        if (list.moves) goalDp()?.let(::animateTo)
    }

    /** The animation is over. A list whose rows never stop changing does not go on for ever. */
    fun finish() {
        if (list.moves) return
        val target = goalDp() ?: return
        if (abs(target - list.offsetDp) <= HEIGHT_EPSILON_DP) return stop()
        if (--animations > 0) return animateTo(target)
        stop()
        list.jumpTo(target)
    }

    private fun goalDp(): Float? = when (goal) {
        NONE -> null
        END -> metrics.maxScrollDp()
        else -> metrics.scrollOffsetForIndexDp(goal)
    }

    private fun animateTo(targetDp: Float) {
        var target = targetDp
        farScrollStart(list.offsetDp, target, metrics.viewportExtentDp)?.let { start ->
            list.jumpTo(start)
            // The rows there have their own heights now.
            target = goalDp() ?: if (metrics.pinned) metrics.maxScrollDp() else target
        }
        list.animateBy(target - list.offsetDp)
        // Less than a pixel is left, so nothing moves and nothing calls [finish].
        if (!list.moves) stop()
    }

    companion object {
        /** Also what [BakeListRows.rowAfter] gives for a row that went. */
        const val NONE = -1
        const val END = Int.MAX_VALUE
        const val MOST_ANIMATIONS = 3
    }
}
