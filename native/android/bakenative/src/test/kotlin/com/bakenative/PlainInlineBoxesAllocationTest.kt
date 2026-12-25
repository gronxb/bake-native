package com.bakenative

import android.graphics.Canvas
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The bytes on the Java heap of an update that gives every box in a text another background. The printed lines are for
 * a comparison of two commits: this file is the same on both.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PlainInlineBoxesAllocationTest {
    @Volatile private var kept: Any? = null

    private val bean = allocationCounter()

    /** The lowest of five rounds of a warmed loop. */
    private fun bytesPerCall(call: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                call(i and 1) // 0 and 1 are never new objects, as a larger Int in a lambda is.
                i++
            }
        }
        repeat(10) { run(200) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(100)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 100.0
    }

    @Test
    fun anUpdateOfEveryBox() {
        val boxes = PlainInlineBoxes()
        val canvas = Canvas()
        boxes.commit(0)
        val commit = bytesPerCall { boxes.commit(it) }
        val whole = bytesPerCall { boxes.commit(it); boxes.text.drawInlineBoxes(canvas) }
        val again = bytesPerCall { boxes.text.drawInlineBoxes(canvas) }
        val planted = bytesPerCall { boxes.commit(it); boxes.text.drawInlineBoxes(canvas); kept = Any() }
        assertEquals("SETUP: every box is prepared", PLAIN_BOXES, boxes.text.preparedInlineBoxes.size)
        assertTrue("SETUP: one object of 16 B must be seen, $whole B and $planted B", planted >= whole + 16)
        println("BOXCOUNT bytes of a commit $commit")
        println("BOXCOUNT bytes of a commit and its drawing $whole")
        println("BOXCOUNT bytes of a drawing without a change $again")
    }

    /** Not a part of the row, which starts after the first commit: what a text pays once for its boxes. */
    @Test
    fun theFirstCommitOfAText() {
        repeat(20) { PlainInlineBoxes().commit(0) }
        val lowest = (0 until 5).minOf {
            val boxes = PlainInlineBoxes()
            val start = bean.currentThreadAllocatedBytes
            boxes.commit(0)
            bean.currentThreadAllocatedBytes - start
        }
        println("BOXCOUNT bytes of the first commit $lowest")
    }
}
