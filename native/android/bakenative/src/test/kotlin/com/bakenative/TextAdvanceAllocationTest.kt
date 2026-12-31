package com.bakenative

import android.text.TextPaint
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Asking for a width makes no object of ours (#1086). Android and Robolectric can allocate in Android's own method, so
 * the same call is measured without our code.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextAdvanceAllocationTest {
    @Volatile private var kept: Any? = null
    private var sum = 0f
    private val bean = allocationCounter()
    private val paint = TextPaint().apply { textSize = 40f }

    /** The bytes of one [ask]; the lowest of five rounds counts. */
    private fun bytes(ask: () -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                ask()
                i++
            }
        }
        repeat(10) { run(500) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            run(500)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest / 500.0
    }

    private fun assertNoObject(text: String, android: () -> Unit) {
        val theirs = bytes(android)
        val ours = bytes { sum += paint.drawnAdvance(text, 0, text.length) }
        val planted = bytes {
            sum += paint.drawnAdvance(text, 0, text.length)
            kept = Any()
        }
        val measured = "Android $theirs B, host $ours B, host and one object $planted B"
        println("width of \"$text\", $measured")
        assertEquals("SETUP: one object of 16 B for each question is seen, $measured", 16.0, planted - ours, 0.5)
        assertEquals("bytes our code adds, $measured", 0.0, ours - theirs, 0.5)
    }

    @Test
    fun aTextWithoutRightToLeftLetters() {
        val text = "A label of a button"
        assertNoObject(text) { sum += paint.getRunAdvance(text, 0, text.length, 0, text.length, false, text.length) }
    }

    @Test
    fun aRightToLeftText() {
        val text = "שלום עולם"
        val widths = FloatArray(64)
        val asked: CharSequence = text
        assertNoObject(text) { sum += paint.getTextWidths(asked, 0, text.length, widths) }
    }
}
