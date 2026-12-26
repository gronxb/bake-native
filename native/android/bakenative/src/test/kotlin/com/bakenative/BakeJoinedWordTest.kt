package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Which text a piece is drawn from. The letter forms are proved on a device. */
class BakeJoinedWordTest {
    private fun runs(vararg texts: Pair<String, Boolean>) =
        texts.map { (text, joins) -> BakeInlineRun(text = text, joinsPrevious = joins) }

    private fun piece(runs: List<BakeInlineRun>, index: Int, start: Int, end: Int, sign: Boolean = false) =
        pieceText(runs, BakeInlineTextFragment(runIndex = index, utf16Start = start, utf16End = end, isEllipsis = sign), "…")
            ?.let { Triple(it.text, it.start, it.end) }

    @Test
    fun aPieceThatJoinsNothingIsATextOfItsOwn() {
        val runs = runs("see " to false, "one two" to false)
        assertEquals(Triple("two", 0, 3), piece(runs, 1, 4, 7))
    }

    @Test
    fun aPieceOfAJoinedWordIsAPartOfTheWholeWord() {
        val runs = runs("a" to false, "\u0645" to false, "\u062D\u0645" to true, "\u062F" to true, "b" to false)
        val word = "\u0645\u062D\u0645\u062F"
        assertEquals(Triple(word, 0, 1), piece(runs, 1, 0, 1))
        assertEquals(Triple(word, 1, 3), piece(runs, 2, 0, 2))
        assertEquals("the part of the run on the second line", Triple(word, 2, 3), piece(runs, 2, 1, 2))
        assertEquals(Triple(word, 3, 4), piece(runs, 3, 0, 1))
        assertEquals(Triple("b", 0, 1), piece(runs, 4, 0, 1))
    }

    @Test
    fun aPieceCanEndInTheNextJoinedRun() {
        val runs = runs("\u0645" to false, "\u064F" to true, "\u062D" to true)
        assertEquals("the letter and its mark", Triple("\u0645\u064F\u062D", 0, 2), piece(runs, 0, 0, 2))
    }

    @Test
    fun theSignIsNoPartOfTheWord() {
        val runs = runs("\u0645" to false, "\u062D" to true, "" to false)
        assertEquals(Triple("…", 0, 1), piece(runs, 2, 0, 0, sign = true))
        assertEquals(Triple("…", 0, 1), piece(runs, 1, 0, 0, sign = true))
    }

    @Test
    fun aPlaceOutsideTheTextIsNoPiece() {
        val runs = runs("ab" to false, "\u0645" to false, "\u062D" to true)
        assertNull(piece(runs, 0, 0, 3))
        assertNull(piece(runs, 0, 1, 1))
        assertNull(piece(runs, 0, -1, 1))
        assertNull(piece(runs, 1, 0, 3))
    }
}
