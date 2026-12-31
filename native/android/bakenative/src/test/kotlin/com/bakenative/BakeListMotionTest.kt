package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListMotionTest {
    private val motion = BakeListMotion()

    @Test
    fun aDragIsTheReadersUntilTheListRests() {
        motion.readerDrags()
        assertTrue(motion.movesReader(moved = true))
        assertTrue(motion.isScroll(moved = false))
        assertTrue("the reader's scroll ends here", motion.rests())
        assertFalse(motion.movesReader(moved = false))
        assertFalse("nothing ends twice", motion.rests())
    }

    @Test
    fun anAnimationOfTheAppIsAScrollButNotTheReaders() {
        motion.appAnimates()
        assertFalse(motion.movesReader(moved = true))
        assertTrue(motion.isScroll(moved = true))
        assertFalse(motion.rests())
        assertFalse(motion.isApps)
    }

    @Test
    fun aDragEndsTheAnimationAndAnAnimationEndsTheDrag() {
        motion.appAnimates()
        motion.readerDrags()
        assertFalse(motion.isApps)
        assertTrue(motion.isReaders)
        motion.appAnimates()
        assertTrue(motion.isApps)
        assertFalse(motion.isReaders)
        motion.readerDrags()
        motion.appRests()
        assertTrue("only the app rests", motion.isReaders)
    }

    @Test
    fun aMoveWithoutADragOrAnAnimationIsTheReaders() {
        assertTrue("a wheel, or Android for the focus", motion.movesReader(moved = true))
        assertTrue(motion.isScroll(moved = true))
        assertFalse(motion.movesReader(moved = false))
        assertFalse(motion.isScroll(moved = false))
    }

    @Test
    fun whatTheListDoesItselfIsNobodysScrollAlsoWhenItIsNested() {
        motion.readerDrags()
        motion.byItself {
            motion.byItself { assertFalse(motion.isScroll(moved = true)) }
            assertFalse("still inside", motion.isScroll(moved = true))
            assertFalse(motion.movesReader(moved = true))
        }
        assertTrue(motion.isScroll(moved = true))
    }

    @Test
    fun aListThatRestsDuringItsOwnMoveEndsNoScrollOfTheReader() {
        motion.readerDrags()
        motion.byItself { assertFalse(motion.rests()) }
        assertFalse(motion.isReaders)
    }

    @Test
    fun aMoveOfItsOwnEndsAlsoByAnError() {
        val thrown = runCatching { motion.byItself { error("no layout") } }.exceptionOrNull()
        assertEquals("no layout", thrown?.message)
        assertFalse(motion.isOwn)
    }
}
