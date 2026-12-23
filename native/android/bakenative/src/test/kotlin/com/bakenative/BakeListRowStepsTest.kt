package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class BakeListRowStepsTest {
    /** Applies the steps as RecyclerView does, one after the other. New items are null. */
    private fun apply(before: Int, after: Int, kept: List<ListRowMove>, steps: MutableList<String> = mutableListOf()): List<Int?> {
        val items = MutableList<Int?>(before) { it }
        listRowSteps(
            before, after, kept,
            move = { from, to ->
                steps.add("move $from $to")
                items.add(to, items.removeAt(from))
            },
            insert = { at, count ->
                steps.add("insert $at $count")
                items.addAll(at, List(count) { null })
            },
            remove = { at, count ->
                steps.add("remove $at $count")
                repeat(count) { items.removeAt(at) }
            },
        )
        return items
    }

    @Test
    fun everyKeptItemReachesItsPlaceForAnyChange() {
        val random = Random(684)
        repeat(2_000) {
            val before = random.nextInt(0, 14)
            val after = random.nextInt(0, 14)
            val count = random.nextInt(0, minOf(before, after) + 1)
            val kept = (0 until before).shuffled(random).take(count)
                .zip((0 until after).shuffled(random)) { from, to -> ListRowMove(from, to) }
            val items = apply(before, after, kept)
            assertEquals("$before $after $kept", after, items.size)
            for (move in kept) assertEquals("$before $after $kept", move.from, items[move.to])
        }
    }

    @Test
    fun oneNewRowIsOneStepAndNoChangeIsNone() {
        val steps = mutableListOf<String>()
        apply(10, 11, listOf(ListRowMove(0, 0), ListRowMove(1, 2), ListRowMove(2, 3)), steps)
        assertEquals(listOf("insert 1 1"), steps)
        steps.clear()
        apply(10, 10, listOf(ListRowMove(3, 3), ListRowMove(4, 4)), steps)
        assertTrue(steps.isEmpty())
    }
}
