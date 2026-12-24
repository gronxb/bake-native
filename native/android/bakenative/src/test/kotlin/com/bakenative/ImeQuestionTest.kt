package com.bakenative

import com.bakenative.ImeQuestion.Next.ASK
import com.bakenative.ImeQuestion.Next.TELL
import com.bakenative.ImeQuestion.Next.WAIT
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ImeQuestionTest {
    private val question = ImeQuestion()
    private val page = "page"
    private val extra = "extra"

    private fun read(number: Int, laidOut: Any?, needs: Int = 2, ask: Any = extra): ImeQuestion.Next {
        question.unsure(needs, number, 0, 0, 0)
        return question.next(laidOut, ask).also { if (it == TELL) question.close() }
    }

    @Test
    fun aSureReadingCountsAtOnce() {
        question.sure()
        assertEquals(TELL, question.next(page, extra))
        assertFalse(question.isOpen)
    }

    @Test
    fun theSameNumbersCountAfterAsManyAnswersAsAreNeeded() {
        assertEquals(listOf(ASK, ASK, TELL), listOf(read(1, page), read(1, extra), read(1, extra)))
        assertEquals(listOf(ASK, TELL), listOf(read(2, page, needs = 1), read(2, extra, needs = 1)))
    }

    /** The last answer comes from another window, and new numbers from there start the count again. */
    @Test
    fun theLastOneIsAsked() {
        fun read(number: Int, laidOut: Any?): Pair<ImeQuestion.Next, Any?> {
            question.unsure(3, number, 0, 0, 0, last = page)
            return question.next(laidOut, extra) to question.window
        }
        assertEquals(ASK to extra, read(1, page))
        assertEquals(ASK to extra, read(1, extra))
        assertEquals(ASK to page, read(1, extra))
        assertEquals(WAIT to page, read(1, extra))
        assertEquals(ASK to extra, read(2, page))
        assertEquals(ASK to extra, read(2, extra))
        assertEquals(ASK to page, read(2, extra))
        assertEquals(TELL to page, read(2, page))
    }

    /** One is on its way until the asked window is laid out. Other windows are no answer. */
    @Test
    fun onlyOneIsOnItsWay() {
        assertEquals(ASK, read(1, page))
        repeat(5) { assertEquals(WAIT, read(1, page)) }
        assertEquals(WAIT, read(2, page))
        assertEquals(ASK, read(2, extra))
    }

    @Test
    fun aChangeStartsTheCountAgain() {
        assertEquals(ASK, read(0, page))
        for (size in 1..30) assertEquals("size $size", ASK, read(size, extra))
        assertEquals(listOf(ASK, TELL), listOf(read(30, extra), read(30, extra)))
    }

    /** A window whose numbers never agree is laid out in every frame while its page scrolls. */
    @Test
    fun whatHasBeenToldIsNotAskedAgain() {
        assertEquals(listOf(ASK, ASK, TELL), listOf(read(1, page), read(1, extra), read(1, extra)))
        repeat(100) { assertEquals(TELL, read(1, if (it % 2 == 0) page else extra)) }
        assertEquals(ASK, read(2, page))
    }

    @Test
    fun aClosedOneIsNotAnsweredByTheNextLayout() {
        assertEquals(ASK, read(1, page))
        question.close()
        assertEquals(ASK, read(1, extra))
    }

    @Test
    fun aWindowThatHasGoneLeavesNoQuestion() {
        assertEquals(ASK, read(1, page))
        question.gone(page)
        assertTrue(question.isOpen)
        question.gone(extra)
        assertFalse(question.isOpen)
    }

    @Test
    fun withoutALayoutThePageDidNotSeeItMove() {
        assertEquals(ASK, read(1, null, needs = 1))
        question.unsure(1, 1, 0, 0, 0)
        assertEquals(TELL, question.next(extra, extra))
        assertFalse(question.moves)
        question.close()
        assertTrue(question.moves)
    }
}
