package com.bakenative

import kotlin.math.max
import org.junit.rules.ExternalResource

/**
 * The rule of `list_goal.rs` for JVM tests, which run without the native library. `goals.json` holds both: the core's
 * tests and [ListScrollGoalTest] read it.
 */
class CoreListGoals : ExternalResource() {
    private val native = BakeListGoalRule.core

    override fun before() {
        BakeListGoalRule.core = object : BakeListGoalRule.Core {
            override fun start(request: Int, sticky: Boolean, target: Float, maxScroll: Float) = when {
                sticky && (request == LIST_GOAL_END || maxScroll - target <= 24f) -> LIST_GOAL_PINNED
                request == LIST_GOAL_OFFSET -> LIST_GOAL_NONE
                else -> request
            }

            override fun afterRows(goal: Int, edits: IntArray, count: Int, staysAtStart: Boolean): Int {
                val now = if (goal < 0 || staysAtStart) -1 else rowAfter(edits, goal)
                return if (now in 0 until count) now else LIST_GOAL_NONE
            }

            override fun isOver(goal: Int, moving: Boolean, viewport: Float, measured: Boolean) =
                goal == LIST_GOAL_NONE || (!moving && viewport > 0f && measured)

            override fun viewEdge(pixel: Float) = max(0.5f, pixel) + 0.01f
        }
    }

    override fun after() {
        BakeListGoalRule.core = native
    }
}

/** The new index of an old row, or -1 when it went. */
internal fun rowAfter(edits: IntArray, row: Int): Int {
    var now = row
    for (e in edits.indices step 3) {
        if (row < edits[e]) break
        if (row < edits[e] + edits[e + 1]) return -1
        now += edits[e + 2] - edits[e + 1]
    }
    return now
}

private var commands = 1_000_000

/** `scrollToEnd` of JavaScript. */
internal fun BakeRecyclerList.scrollToEnd(animated: Boolean) = applyScrollToIndex(++commands, LIST_GOAL_END, animated)
