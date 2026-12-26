package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListOwedShiftTest {
    private val owed = BakeListOwedShift()

    private fun pay(): Pair<Float, Float> {
        var paid = 0f to 0f
        owed.pay { moved, shift -> paid = moved to shift }
        return paid
    }

    @Test
    fun theRowsOfOneLayoutArePaidOnceAndTogether() {
        assertTrue(owed.add(40f, 40f))
        assertFalse("one payment is on its way", owed.add(40f, 0f))
        assertFalse(owed.add(-30f, -30f))
        assertEquals(110f to 10f, pay())
        assertTrue("the next layout owes again", owed.add(5f, 5f))
        assertEquals(5f to 5f, pay())
    }

    @Test
    fun aRowMeasuredDuringThePaymentIsOwedAgain() {
        owed.add(40f, 40f)
        var again = false
        owed.pay { _, _ -> again = owed.add(20f, 20f) }
        assertTrue(again)
        assertEquals(20f to 20f, pay())
    }
}
