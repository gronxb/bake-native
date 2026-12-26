package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

class BakeStackNestingTest {
    private class Stack(val name: String, val order: Long, val outer: Stack? = null)

    private fun pick(vararg stacks: Stack) = innermost(stacks.toList(), Stack::order, Stack::outer)?.name

    private val home = Stack("home", 5)
    private val sheet = Stack("sheet", 2, home)
    private val deep = Stack("deep", 1, sheet)

    @Test
    fun theInnermostGoesFirstAlsoWhenItsPageIsOlder() {
        assertEquals("deep", pick(home, sheet, deep))
        assertEquals("deep", pick(deep, sheet, home))
    }

    @Test
    fun aStackThatIsNoCandidateIsPassedOver() {
        assertEquals("deep", pick(home, deep))
        assertEquals("home", pick(home))
        assertEquals(null, pick())
    }

    @Test
    fun besideEachOtherTheNewestGoesFirst() {
        val other = Stack("other", 4)
        assertEquals("sheet", pick(other, home, sheet))
        assertEquals("other", pick(Stack("old", 3), other, sheet))
        assertEquals("second", pick(home, sheet, Stack("second", 3, home)))
    }
}
