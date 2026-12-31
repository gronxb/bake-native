package com.bakenative

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import com.bakenative.batch.BakeBatchSink
import com.bakenative.batch.BakeCommitBatchDecoder
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.RecordingBatchSink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The joins of a border with a color per side cost no bytes, neither in a commit nor in a frame. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
// Without it Robolectric's canvas writes every call into one growing text: slower with each frame, and in the count.
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BorderJoinsAllocationTest {
    @Volatile private var kept: Any? = null

    private val bean = allocationCounter()

    /** The lowest of five rounds of a warmed loop. */
    private fun bytesPerCall(call: () -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                call()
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

    @Test
    fun decodingTheJoinsAllocatesNothing() {
        val recorder = RecordingBatchSink(mutableListOf())
        var boxes = 0
        val decoder = BakeCommitBatchDecoder(object : BakeBatchSink by recorder {
            override fun applyPaint(view: Long, visual: DecodedPaint) {
                boxes = visual.inlineBoxes.size
            }
        })
        for ((name, batch) in mapOf("inline" to BorderPaintBatch.EQUAL.inline(), "block" to BorderPaintBatch.EQUAL.block())) {
            val decode = { decoder.decode(batch, batch.limit(), 0, 0, 0, 0, null) }
            assertEquals(name, 0.0, bytesPerCall(decode), 0.0)
            assertEquals(name, if (name == "inline") 1 else 0, boxes)
            assertTrue("$name: one object in each commit must be seen", bytesPerCall { decode(); kept = Any() } >= 16)
        }
    }

    /**
     * The canvas and the paths are the platform's and count for themselves under Robolectric, so the frame is compared
     * with one of a border in one color, which has the same clip and no sides, plus the calls the four sides need.
     */
    @Test
    fun drawingTheSidesAllocatesNothingOfItsOwn() {
        fun box(oneColor: Boolean): BakeBoxVisual {
            val box = BakeBoxVisual()
            val recorder = RecordingBatchSink(mutableListOf())
            val batch = BorderPaintBatch.CUT.inline()
            BakeCommitBatchDecoder(object : BakeBatchSink by recorder {
                override fun applyPaint(view: Long, visual: DecodedPaint) {
                    val paint = visual.inlineBoxes.single()
                    if (oneColor) {
                        paint.borderColorRight = TOP
                        paint.borderColorBottom = TOP
                        paint.borderColorLeft = TOP
                    }
                    box.applyInlineBox(paint, 1f)
                }
            }).decode(batch, batch.limit(), 0, 0, 0, 0, null)
            return box
        }
        val canvas = Canvas()
        val (plain, sided) = box(oneColor = true) to box(oneColor = false)
        assertTrue("setup failed", sided.splitBorder && !plain.splitBorder)
        val path = Path()
        val paint = Paint()
        val drawPlain = { plain.drawBorder(canvas, 100f, 60f) }
        // What Android itself is asked for more: the clip, a color and a path for each of the three sides, and two
        // more paths to draw.
        val android = {
            val save = canvas.save()
            canvas.clipPath(path)
            for (side in 0..2) {
                paint.color = TOP
                path.rewind()
                path.moveTo(0f, 0f)
                path.lineTo(1f, 0f)
                path.lineTo(1f, 1f)
                path.lineTo(0f, 1f)
                path.close()
                if (side > 0) canvas.drawPath(path, paint)
            }
            canvas.restoreToCount(save)
        }
        val drawSides = { sided.drawBorder(canvas, 100f, 60f) }
        val allowed = bytesPerCall { drawPlain(); android() }
        val sides = bytesPerCall(drawSides)
        val planted = bytesPerCall { drawSides(); kept = Any() }
        println("a frame of a border with a color per side: $sides B, Android's own calls: $allowed B, with one object: $planted B")
        assertTrue("the sides add ${sides - allowed} B to a frame", sides <= allowed)
        assertTrue("one object in each frame must be seen", planted >= sides + 16)
    }
}
