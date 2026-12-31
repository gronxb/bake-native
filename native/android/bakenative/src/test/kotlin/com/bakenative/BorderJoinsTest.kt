package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import com.bakenative.batch.BakeCommitBatchDecoder
import com.bakenative.batch.DecodedBatchOp
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.RecordingBatchSink
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A rounded border with a color per side, in pixels. It is thicker in its corners than at the corner of the
 * padding box, and each side paints its part of that up to the inner curve.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BorderJoinsTest {
    private fun decode(batch: ByteBuffer): DecodedPaint {
        val calls = mutableListOf<DecodedBatchOp>()
        BakeCommitBatchDecoder(RecordingBatchSink(calls)).decode(batch, batch.limit(), 0, 0, 0, 0, null)
        return (calls.single() as DecodedBatchOp.ApplyPaint).visual
    }

    private fun inline(batch: BorderPaintBatch) = BakeBoxVisual().apply {
        applyInlineBox(decode(batch.inline()).inlineBoxes.single(), 1f)
    }

    /** What `AndroidBatchRegistry.applyPaint` does with the painter of a view. */
    private fun block(batch: BorderPaintBatch) = BakeBoxVisual().apply {
        val paint = decode(batch.block())
        val (tl, tr, br, bl) = paint.radius
        applyVisual(paint.bgArgb, tl, tr, br, bl, paint.borderWidth, paint.borderArgb, paint.borderStyle, false)
        val (top, right, bottom, left) = paint.borderWidths
        applyBorderWidths(top, right, bottom, left)
        applyResolved(paint, 1f)
    }

    private fun check(name: String, box: BakeBoxVisual, expected: Map<Pair<Int, Int>, Int>) {
        val bitmap = Bitmap.createBitmap(100, 60, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        box.drawBackground(canvas, 100f, 60f)
        box.drawBorder(canvas, 100f, 60f)
        val got = expected.mapValues { (at, _) -> Integer.toHexString(bitmap.getPixel(at.first, at.second)) }
        assertEquals(name, expected.mapValues { Integer.toHexString(it.value) }, got)
    }

    // In each corner one pixel on both sides of the join, all beyond the corner of the padding box (10, 10).
    private val leftCorners = mapOf(
        (14 to 12) to TOP, (12 to 14) to LEFT, (14 to 47) to BOTTOM, (12 to 45) to LEFT,
        // Controls: the straight sides, and the inside of the curve.
        (50 to 5) to TOP, (5 to 30) to LEFT, (50 to 55) to BOTTOM, (19 to 19) to INSIDE, (19 to 40) to INSIDE,
    )
    private val equal = leftCorners + mapOf(
        (85 to 12) to TOP, (87 to 14) to RIGHT, (85 to 47) to BOTTOM, (87 to 45) to RIGHT, (95 to 30) to RIGHT,
    )
    private val cut = leftCorners + mapOf((99 to 5) to TOP, (99 to 55) to BOTTOM, (99 to 30) to INSIDE)

    @Test
    fun theSidesOfAnInlineBoxReachTheInnerCurve() = check("inline", inline(BorderPaintBatch.EQUAL), equal)

    @Test
    fun theSidesOfAPieceOfABrokenLineReachTheInnerCurve() = check("cut", inline(BorderPaintBatch.CUT), cut)

    @Test
    fun theSidesOfAPlainBoxReachTheInnerCurve() = check("block", block(BorderPaintBatch.EQUAL), equal)
}
