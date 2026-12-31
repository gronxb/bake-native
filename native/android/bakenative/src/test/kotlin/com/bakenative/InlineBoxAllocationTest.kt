package com.bakenative

import android.graphics.Paint
import android.graphics.RectF
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A box in a text is prepared again when it changes. One that draws no border pays nothing for the joins of a border
 * with a color per side: it makes the objects written out in [parts], and no more.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class InlineBoxAllocationTest {
    @Volatile private var kept: Any? = null

    private val bean = allocationCounter()
    private val text = BakeText(RuntimeEnvironment.getApplication())

    /** The lowest of five rounds of a warmed loop. */
    private fun bytesPerCall(call: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                call(i and 1) // 0 and 1 are never new objects, as a larger Int in a lambda is.
                i++
            }
        }
        repeat(10) { run(5_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 1000.0
    }

    /** The paragraph's only box gets another background, and is prepared for the next frame. */
    private fun change(box: BakeInlineBoxPaint): (Int) -> Unit {
        val boxes = listOf(box)
        return { i ->
            box.bgArgb = if (i == 0) TOP else BOTTOM
            text.applyInlinePaint(boxes, emptyList())
            text.ensureInlineBoxCache()
        }
    }

    private fun box() = BakeInlineBoxPaint(w = 100f, h = 60f, opacity = 1f)

    private fun BakeInlineBoxPaint.withJoins() = apply {
        joinTlX = 6f; joinTlY = 6f; joinTrX = 6f; joinTrY = 6f
        joinBrX = 6f; joinBrY = 6f; joinBlX = 6f; joinBlY = 6f
    }

    /** What one box with a background and no border needs, beside the fields of its [BakeBoxVisual]. */
    private fun parts(visual: BakeBoxVisual) {
        kept = RectF()
        repeat(3) { kept = FloatArray(8) } // The radii of the box, of its padding box and of the border's middle line.
        repeat(4) { kept = FloatArray(4) } // The side widths, twice, and the ends and stops of a gradient.
        repeat(3) { kept = IntArray(4) } // The side colors, twice, and the colors of a gradient.
        kept = Paint(Paint.ANTI_ALIAS_FLAG).also { it.color = TOP }
        kept = PreparedInlineBox(visual, 0f, 0f, 100f, 60f)
    }

    @Test
    fun aBoxWithoutABorderPaysNothingForTheJoins() {
        // A box that cannot be seen is not prepared: the change of the paragraph alone.
        val paragraph = bytesPerCall(change(box().apply { opacity = 0f }))
        assertEquals("SETUP: that box is not prepared", 0, text.preparedInlineBoxes.size)
        val visual = BakeBoxVisual()
        val allowed = paragraph + bytesPerCall { parts(visual) } + VISUAL
        val rows = mapOf(
            "no border" to box(),
            "a border of width 0" to box().withJoins(),
            "a border of style none" to box().withJoins().apply {
                borderTop = 2f; borderRight = 2f; borderBottom = 2f; borderLeft = 2f
                borderColorTop = TOP; borderColorRight = RIGHT; borderColorBottom = BOTTOM; borderColorLeft = LEFT
                borderStyle = 3
            },
        )
        val tooMany = mutableListOf<String>()
        for ((name, box) in rows) {
            val change = change(box)
            val bytes = bytesPerCall(change)
            assertEquals("SETUP: $name is prepared", 1, text.preparedInlineBoxes.size)
            val planted = bytesPerCall { change(it); kept = Any() }
            val measured = "$name: $bytes B, allowed $allowed B, with one object more $planted B"
            println("a changed box in a text, $measured")
            assertTrue("SETUP: one object of 16 B must be seen, $measured", planted >= bytes + 16)
            // Objects come in steps of 8 B.
            if (bytes >= allowed + 8) tooMany += measured
        }
        assertEquals("boxes that make more than their parts", emptyList<String>(), tooMany)
    }

    private companion object {
        /** The object itself: a header of 12 B, 30 fields of 4 B and 11 of 1 B, in steps of 8 B. */
        const val VISUAL = 144
    }
}
