package com.bakenative

import kotlin.math.max
import org.junit.rules.ExternalResource

/**
 * A stand-in for the rule of `list_goal.rs` in JVM tests, which run without the native library. It is no second rule:
 * the core decides, and `goals.json` holds both. The core's tests and [ListScrollGoalTest] read it.
 */
class CoreListGoals : ExternalResource() {
    private val native = BakeListGoalRule.core
    private val nativeSlotNeed = BakeListSlotNeedRule.core

    /** How often a list asked the core. */
    var questions = 0
        private set

    private fun <T> answer(value: T): T {
        questions++
        return value
    }

    override fun before() {
        BakeListSlotNeedRule.core = coreSlotNeed
        BakeListGoalRule.core = object : BakeListGoalRule.Core {
            override fun start(request: Int, sticky: Boolean, target: Float, maxScroll: Float) = answer(
                when {
                    sticky && (request == LIST_GOAL_END || maxScroll - target <= 24f) -> LIST_GOAL_PINNED
                    request == LIST_GOAL_OFFSET -> LIST_GOAL_NONE
                    else -> request
                },
            )

            override fun afterRows(goal: Int, edits: IntArray, count: Int, staysAtStart: Boolean): Int {
                val now = if (goal < 0 || staysAtStart) -1 else rowAfter(edits, goal)
                return answer(if (now in 0 until count) now else LIST_GOAL_NONE)
            }

            override fun isOver(goal: Int, moving: Boolean, viewport: Float, measured: Boolean) =
                answer(goal == LIST_GOAL_NONE || (!moving && viewport > 0f && measured))

            override fun viewEdge(pixel: Float) = answer(max(0.5f, pixel) + 0.01f)
        }
    }

    override fun after() {
        BakeListSlotNeedRule.core = nativeSlotNeed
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
