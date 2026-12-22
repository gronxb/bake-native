package com.bakenative

import com.bakenative.batch.BakeCommitBatchDecoder
import com.bakenative.batch.DecodedBatchOp
import com.bakenative.batch.RecordingBatchSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeInlinePaintTest {
    @Test
    fun unpackLayoutUnitDecodesFractionalQuarterAndHalfPixelWidths() {
        assertEquals(0f, unpackLayoutUnit(0), 1e-6f)
        assertEquals(0.5f, unpackLayoutUnit(32), 1e-6f)
        assertEquals(1.0f, unpackLayoutUnit(64), 1e-6f)
        assertEquals(1.5f, unpackLayoutUnit(96), 1e-6f)
        assertEquals(2.25f, unpackLayoutUnit(144), 1e-6f)
    }

    @Test
    fun directPaintSpanDecodesInlineBoxAndInlineTextAndClearsOnNextRecord() {
        // Direct prefix header (8 bytes) + record 1 (32 + 2*64 = 160 bytes) + record 2 (32 + 64 = 96 bytes)
        val totalPrefix = 8 + 160 + 96
        val buf = ByteBuffer.allocateDirect(totalPrefix).order(ByteOrder.nativeOrder())
        buf.put(0, 254.toByte())
        buf.putInt(4, totalPrefix)

        // Record 1: OP_APPLY_PAINT (tag 6) at seq 0, view 7, count = 2, content_bytes = 0
        var at = 8
        buf.putInt(at, 0) // seq
        buf.putInt(at + 4, 6) // OP_APPLY_PAINT
        buf.putInt(at + 8, 7) // view lo
        buf.putInt(at + 12, 0) // view hi
        buf.putInt(at + 16, 2) // count
        buf.putInt(at + 20, 0) // content bytes
        buf.putFloat(at + 24, 1f) // opacity
        buf.putInt(at + 28, 0) // flags

        // Item 0: INLINE_BOX (tag 11)
        val i0 = at + 32
        buf.putInt(i0, 11)
        buf.putInt(i0 + 4, (255 shl 8) or (0x0F shl 4) or 1) // dashed, all sides, opacity 1.0
        buf.putFloat(i0 + 16, 12.5f)
        buf.putFloat(i0 + 20, 3f)
        buf.putFloat(i0 + 24, 37f)
        buf.putFloat(i0 + 28, 30f)
        buf.putInt(i0 + 32, 0xFFEE_F0F4.toInt())
        buf.putInt(i0 + 36, 0xFF8A_8A8E.toInt())
        buf.putFloat(i0 + 40, 6f)
        buf.putFloat(i0 + 44, 6f)
        buf.putFloat(i0 + 48, 6f)
        buf.putFloat(i0 + 52, 6f)
        buf.putInt(i0 + 56, 64 or (128 shl 16)) // top=1, bottom=2
        buf.putInt(i0 + 60, 96 or (32 shl 16)) // right=1.5, left=0.5

        // Item 1: INLINE_TEXT (tag 12)
        val i1 = i0 + 64
        buf.putInt(i1, 12)
        buf.putInt(i1 + 4, 2 or (1 shl 16)) // run=2, rtl=true
        buf.putFloat(i1 + 16, 18.5f)
        buf.putFloat(i1 + 20, 5f)
        buf.putFloat(i1 + 24, 24f)
        buf.putFloat(i1 + 28, 18f)
        buf.putFloat(i1 + 32, 19f) // baseline
        buf.putFloat(i1 + 36, 14f) // ascent
        buf.putFloat(i1 + 40, 4f) // descent
        buf.putInt(i1 + 52, 1) // utf16Start
        buf.putInt(i1 + 56, 4) // utf16End
        buf.putInt(i1 + 60, 1) // line

        // Record 2: plain OP_APPLY_PAINT with count = 1 (FILL only) must clear reused inline lists
        at = 8 + 160
        buf.putInt(at, 0)
        buf.putInt(at + 4, 6)
        buf.putInt(at + 8, 8)
        buf.putInt(at + 12, 0)
        buf.putInt(at + 16, 1)
        buf.putInt(at + 20, 0)
        buf.putFloat(at + 24, 1f)
        buf.putInt(at + 28, 0)
        buf.putInt(at + 32, 1) // FILL
        buf.putInt(at + 64, 0xFFFF_FFFF.toInt())

        val calls = mutableListOf<DecodedBatchOp>()
        BakeCommitBatchDecoder(RecordingBatchSink(calls)).decode(buf, totalPrefix, 0, 0, 0, 0, null)
        assertEquals(2, calls.size)

        val first = (calls[0] as DecodedBatchOp.ApplyPaint).visual
        assertEquals(1, first.inlineBoxes.size)
        val box = first.inlineBoxes[0]
        assertEquals(12.5f, box.x, 1e-5f)
        assertEquals(3f, box.y, 1e-5f)
        assertEquals(37f, box.w, 1e-5f)
        assertEquals(30f, box.h, 1e-5f)
        assertEquals(0xFFEE_F0F4.toInt(), box.bgArgb)
        assertEquals(0xFF8A_8A8E.toInt(), box.borderArgb)
        assertEquals(1f, box.borderTop, 1e-5f)
        assertEquals(1.5f, box.borderRight, 1e-5f)
        assertEquals(2f, box.borderBottom, 1e-5f)
        assertEquals(0.5f, box.borderLeft, 1e-5f)
        assertEquals(1, box.borderStyle)
        assertEquals(6f, box.radiusTl, 1e-5f)
        assertEquals(1f, box.opacity, 1e-5f)
        assertFalse(box.borderIsRing)

        assertEquals(1, first.inlineFragments.size)
        val frag = first.inlineFragments[0]
        assertEquals(2, frag.runIndex)
        assertTrue(frag.rtl)
        assertEquals(19f, frag.baseline, 1e-5f)
        assertEquals(1, frag.utf16Start)
        assertEquals(4, frag.utf16End)
        assertEquals(1, frag.line)

        val second = (calls[1] as DecodedBatchOp.ApplyPaint).visual
        assertTrue(second.inlineBoxes.isEmpty())
        assertTrue(second.inlineFragments.isEmpty())
    }
}
