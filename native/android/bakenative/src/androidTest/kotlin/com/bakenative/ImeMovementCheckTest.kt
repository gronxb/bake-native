package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The check of the device tests accepts what Android 9 really did, with the times of an API 28 emulator, and rejects each wrong answer. */
class ImeMovementCheckTest {
    private fun times(vararg all: Pair<String, Int>) = all.map { (what, at) -> ImeTime(what.substringBefore(' '), what.substringAfter(' ').toInt(), at.toLong()) }

    private val one = times("height 867" to 0, "question 0" to 0, "willShow 0" to 20, "move 866" to 130, "didShow 867" to 214)

    private fun and(vararg more: Pair<String, Int>) = complaintAboutMovements(one + times(*more), 867)

    @Test
    fun whatAndroidDidIsAccepted() {
        assertNull(and())
        assertNull("930 goes before its movement has ended", and("height 930" to 270, "willShow 867" to 285, "move 929" to 418, "height 867" to 450, "didShow 867" to 713))
        assertNull(
            "930 stays longer than its movement",
            and("height 930" to 542, "willShow 867" to 543, "didShow 930" to 787, "height 867" to 790, "willShow 930" to 791, "didShow 867" to 1111),
        )
        assertNull("930 goes before the page is told", and("height 930" to 270, "height 867" to 274))
        assertNull(
            "the known limit: 867 comes in the last 100 ms of the movement, so a needless second one is not found",
            and("height 930" to 990, "willShow 867" to 1000, "height 867" to 1100, "didShow 867" to 1200, "willShow 867" to 1300, "didShow 867" to 1500),
        )
    }

    @Test
    fun wrongAnswersAreRejected() {
        val pair = arrayOf("willShow 867" to 1000, "didShow 867" to 1200)
        assertEquals("the movement at 1000 has no height of Android", and(*pair))
        assertEquals("one height, two movements", "the movement at 1300 has no height of Android", and("height 930" to 990, "height 867" to 1050, *pair, "willShow 867" to 1300, "didShow 867" to 1500))
        assertEquals("Android never gave 930", and("willShow 867" to 300, "didShow 930" to 500, "willShow 930" to 550, "didShow 867" to 700))
        assertEquals("Android never gave as much as 929", and("height 868" to 990, "height 867" to 1100, "willShow 867" to 1000, "move 929" to 1100, "didShow 867" to 1200))
        assertEquals("the phases are [willShow, didShow, willShow]", and("height 930" to 270, "willShow 867" to 285))
        assertEquals("Android had 930 for 700 ms, and nobody told the page", and("height 930" to 300, "height 867" to 1000))
        assertEquals("5 questions for 1 changes", and("question 0" to 300, "question 0" to 400, "question 0" to 500, "question 0" to 600))
        assertEquals("the test itself saw no keyboard", complaintAboutMovements(one.filter { it.what != ImeTime.HEIGHT }, 867))
        assertEquals("the end is ImeTime(what=didShow, px=867, at=214), right is 741", complaintAboutMovements(one, 741))
    }
}
