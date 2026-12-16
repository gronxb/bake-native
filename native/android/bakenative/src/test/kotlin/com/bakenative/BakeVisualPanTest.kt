package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeVisualPanTest {
    @Test
    fun aDragUpPansThePageUpToTheKeyboardsHeight() {
        // A 900 px keyboard: a 200 px drag up pans 200 px, a long one stops at 900.
        assertEquals(-200f, dragVisualPan(0f, -200f, 900), 0f)
        assertEquals(-900f, dragVisualPan(-800f, -400f, 900), 0f)
    }

    @Test
    fun aDragDownPansBackButNotPastTheLayoutViewportsTop() {
        assertEquals(-100f, dragVisualPan(-300f, 200f, 900), 0f)
        assertEquals(0f, dragVisualPan(-100f, 400f, 900), 0f)
    }

    @Test
    fun noKeyboardNoPan() {
        assertEquals(0f, dragVisualPan(0f, -200f, 0), 0f)
        assertFalse(visualPanHasRoom(0f, -200f, 0))
        // At rest a drag down has nowhere to go; a drag up does.
        assertFalse(visualPanHasRoom(0f, 50f, 900))
        assertTrue(visualPanHasRoom(0f, -50f, 900))
    }

    @Test
    fun aVerticalDragIsPastTheSlopAndMoreVerticalThanHorizontal() {
        val d = BakeVerticalDrag(16f)
        d.down(500f, 1500f)
        assertFalse(d.isVertical(505f, 1490f))
        assertFalse(d.isVertical(700f, 1400f))
        assertTrue(d.isVertical(520f, 1300f))
    }
}
