package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Which text a piece is drawn from. The letter forms are proved on a device. */
class BakeJoinedWordTest {
    private val word = "\u0645\u062D\u0645\u062F"
    private val runs = listOf("a", "abc 12 \u0645", "", "\u062D\u0645", "\u062F c").map { BakeInlineRun(text = it) }

    private fun piece(index: Int, start: Int, end: Int, before: Int = 0, after: Int = 0, sign: Boolean = false) =
        pieceText(
            runs,
            BakeInlineTextFragment(
                runIndex = index, utf16Start = start, utf16End = end, isEllipsis = sign,
                joinedBefore = before, joinedAfter = after,
            ),
            "…",
        )?.let { Triple(it.text, it.start, it.end) }

    @Test
    fun aPieceThatNothingShapesIsATextOfItsOwn() {
        assertEquals(Triple("abc 12 ", 0, 7), piece(1, 0, 7))
        assertEquals(Triple("c", 0, 1), piece(4, 2, 3))
    }

    @Test
    fun aPieceHasExactlyTheUnitsAroundItThatTheCoreNames() {
        assertEquals(Triple(word, 0, 1), piece(1, 7, 8, 0, 3))
        assertEquals(Triple(word, 1, 3), piece(3, 0, 2, 1, 1))
        assertEquals("the part of the run on the second line", Triple(word, 2, 3), piece(3, 1, 2, 2, 1))
        assertEquals(Triple(word, 3, 4), piece(4, 0, 1, 3, 0))
    }

    @Test
    fun aPieceCanEndInTheNextRun() {
        assertEquals(Triple("\u0645\u062D\u0645", 0, 2), piece(1, 7, 9, 0, 1))
        assertEquals("a ligature over the edge", Triple("\u0645\u062D", 0, 2), piece(1, 7, 9))
    }

    @Test
    fun theSignIsNoPartOfTheWord() {
        assertEquals(Triple("…", 0, 1), piece(2, 0, 0, sign = true))
        assertEquals(Triple("…", 0, 1), piece(3, 0, 0, sign = true))
    }

    @Test
    fun aPlaceOutsideTheTextIsNoPiece() {
        assertNull(piece(4, 0, 4))
        assertNull(piece(1, 1, 1))
        assertNull(piece(1, -1, 1))
        assertNull(piece(0, 0, 1, before = 1))
        assertNull("a place from an older text", piece(3, 3, 4, after = 1))
    }
}
