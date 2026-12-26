package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListFrameTest {
    private val frame = BakeListFrame(density = 2.5f)

    @Test
    fun aBoxAnywhereOnThePageHasItsSizeInDp() {
        assertFalse("before the first frame", frame.hasSize)
        assertTrue(frame.set(100, 50, 350, 550))
        assertFalse("the same box again", frame.set(100, 50, 350, 550))
        assertTrue("only its place", frame.set(101, 50, 351, 550))
        assertTrue(frame.hasSize)
        assertEquals(100f, frame.widthDp, 0f)
        assertEquals(200f, frame.heightDp, 0f)
    }

    @Test
    fun theListScrollsAlongOneOfItsSides() {
        frame.set(0, 0, 250, 500)
        assertEquals(200f, frame.alongDp, 0f)
        frame.horizontal = true
        assertEquals(100f, frame.alongDp, 0f)
    }

    @Test
    fun theBorderIsNoPartOfTheSideThatScrolls() {
        frame.set(0, 0, 250, 500)
        frame.edges.set(BakeListEdges(paddingTop = 50f, borderTop = 10f, borderRight = 2f, borderBottom = 20f, borderLeft = 1f))
        assertEquals("the padding scrolls", 170f, frame.alongDp, 0f)
        frame.horizontal = true
        assertEquals(97f, frame.alongDp, 0f)
        frame.set(0, 0, 250, 50)
        frame.horizontal = false
        assertEquals("never below 0", 0f, frame.alongDp, 0f)
    }

    @Test
    fun aBoxWithoutOneOfItsSidesHasNoSize() {
        frame.set(0, 40, 250, 40)
        assertFalse(frame.hasSize)
        frame.set(0, 40, 250, 30)
        assertFalse(frame.hasSize)
        assertEquals("never below 0", 0f, frame.heightDp, 0f)
    }

    @Test
    fun aRowWithAHeightHasAPixelAndAnEmptyRowHasNone() {
        assertEquals(0, frame.rowPx(0f))
        assertEquals(1, frame.rowPx(0.1f))
        assertEquals(125, frame.rowPx(50f))
        assertEquals("a distance can be less than a pixel", 0, frame.px(0.1f))
        assertEquals(-3, frame.px(-1f - 0.1f))
        assertEquals(0.4f, frame.dp(1), 0f)
    }
}
