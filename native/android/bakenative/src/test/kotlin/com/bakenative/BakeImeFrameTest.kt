package com.bakenative

import org.junit.Assert.assertArrayEquals
import org.junit.Test

/** The place of the keyboard in the window, from the edges that Android gives. Independent of any root. */
class BakeImeFrameTest {
    private fun frame(width: Int, height: Int, left: Int, right: Int, bottom: Int, density: Float = 2f) =
        DoubleArray(4) { -1.0 }.also { imeFrameInWindowDp(width, height, left, right, bottom, density, it) }

    private fun check(expected: List<Double>, actual: DoubleArray) = assertArrayEquals(expected.toDoubleArray(), actual, 0.0)

    @Test
    fun anOpenKeyboardEndsAtTheBottomEdge() = check(listOf(0.0, 260.0, 200.0, 140.0), frame(400, 800, 0, 0, 280))

    @Test
    fun aKeyboardBesideTheEdgesHasItsOwnXAndWidth() = check(listOf(20.0, 260.0, 150.0, 140.0), frame(400, 800, 40, 60, 280))

    @Test
    fun aClosedKeyboardIsAtTheBottomEdgeWithoutAHeight() = check(listOf(0.0, 400.0, 200.0, 0.0), frame(400, 800, 40, 60, 0))

    @Test
    fun aKeyboardIsNeverLargerThanTheWindow() = check(listOf(200.0, 0.0, 0.0, 400.0), frame(400, 800, 500, 60, 900))

    @Test
    fun aWindowWithoutASizeHasNoKeyboard() {
        check(listOf(0.0, 0.0, 0.0, 0.0), frame(0, 800, 0, 0, 280))
        check(listOf(0.0, 0.0, 0.0, 0.0), frame(400, 800, 0, 0, 280, density = 0f))
    }
}
