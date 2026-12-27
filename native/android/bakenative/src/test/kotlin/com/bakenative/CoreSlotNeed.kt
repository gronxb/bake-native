package com.bakenative

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val MOST_SLOTS = LIST_ASKS_FOR_ITEMS - 1

/**
 * A stand-in for the rule of `list_slot_need.rs` in JVM tests, which run without the native library. It is no second
 * rule: `docs/design/list-place/slot-need.json` holds both. [CoreListGoals] sets it.
 */
internal val coreSlotNeed = BakeListSlotNeedRule.Core { laidOut, count, closed, short, slots, asked ->
    val rows = ArrayList<Int>()
    var beside = 0
    var closedRuns = 0
    var at = 0
    while (at < count) {
        val first = at++
        val facts = laidOut[2 * first + 1]
        if (facts and 2 == 0) {
            if (facts and 1 == 0) rows += laidOut[2 * first]
            if (facts and 9 == 8) beside++
            continue
        }
        while (at < count && laidOut[2 * at + 1] and 6 == 2) at++
        if ((first until at).any { laidOut[2 * it + 1] and 1 != 0 }) continue
        rows += laidOut[2 * first]
        closedRuns++
    }
    if (short > closedRuns) rows += closed.filter { it !in rows }.take(short - closedRuns)
    if (minOf(slots + rows.size - beside, MOST_SLOTS) <= maxOf(slots, asked)) return@Core IntArray(0)
    (slots until minOf(slots + rows.size, MOST_SLOTS)).reversed().flatMap { listOf(it, rows[it - slots]) }.toIntArray()
}

class CoreSlotNeedTest {
    @Test
    fun theRuleIsTheTable() {
        val table = JSONObject(File("../../../docs/design/list-place/slot-need.json").readText()).getJSONArray("cases")
        fun JSONArray.ints() = IntArray(length()) { getInt(it) }
        assertTrue(table.length() >= 18)
        for (case in (0 until table.length()).map(table::getJSONObject)) {
            val laidOut = case.getJSONArray("laidOut").ints()
            val closed = case.getJSONArray("closed").ints()
            val asks = coreSlotNeed.ask(
                laidOut, laidOut.size / 2, closed, case.getInt("short"), case.getInt("slots"), case.getInt("asked"),
            )
            assertEquals(case.getString("name"), case.getJSONArray("asks").ints().toList(), asks.toList())
        }
    }
}
