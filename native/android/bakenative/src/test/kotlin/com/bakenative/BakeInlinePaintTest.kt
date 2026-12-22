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
    fun directPaintSpanDecodesInlineBoxSplitBordersAndInlineTextAndClearsOnNextRecord() {
        // Direct prefix header (8 bytes) + record 1 (32 + 3*64 = 224 bytes) + record 2 (32 + 64 = 96 bytes)
        val totalPrefix = 8 + 224 + 96
        val buf = ByteBuffer.allocateDirect(totalPrefix).order(ByteOrder.nativeOrder())
        buf.put(0, 254.toByte())
        buf.putInt(4, totalPrefix)

        // Record 1: OP_APPLY_PAINT (tag 6) at seq 0, view 7, count = 3, content_bytes = 0
        var at = 8
        buf.putInt(at, 0) // seq
        buf.putInt(at + 4, 6) // OP_APPLY_PAINT
        buf.putInt(at + 8, 7) // view lo
        buf.putInt(at + 12, 0) // view hi
        buf.putInt(at + 16, 3) // count
        buf.putInt(at + 20, 0) // content bytes
        buf.putFloat(at + 24, 1f) // opacity
        buf.putInt(at + 28, 0) // flags

        // Item 0: INLINE_BOX (tag 11) with split border flag (bit 18)
        val i0 = at + 32
        buf.putInt(i0, 11)
        buf.putInt(i0 + 4, (255 shl 8) or (0x0F shl 4) or (1 shl 18))
        buf.putFloat(i0 + 16, 12.5f)
        buf.putFloat(i0 + 20, 3f)
        buf.putFloat(i0 + 24, 37f)
        buf.putFloat(i0 + 28, 30f)
        buf.putInt(i0 + 32, 0xFFEE_F0F4.toInt())
        buf.putInt(i0 + 36, 0xFFFF_0000.toInt())
        buf.putFloat(i0 + 40, 6f)
        buf.putFloat(i0 + 44, 6f)
        buf.putFloat(i0 + 48, 6f)
        buf.putFloat(i0 + 52, 6f)
        buf.putInt(i0 + 56, 64 or (128 shl 16)) // top=1, bottom=2
        buf.putInt(i0 + 60, 96 or (32 shl 16)) // right=1.5, left=0.5

        // Item 1: INLINE_BOX_BORDER (tag 13) carrying 4 per-side colors, widths, styles
        val i1 = i0 + 64
        buf.putInt(i1, 13)
        buf.putInt(i1 + 4, 0 or (1 shl 8) or (2 shl 16) or (0 shl 24))
        buf.putInt(i1 + 32, 0xFFFF_0000.toInt())
        buf.putInt(i1 + 36, 0xFF00_FF00.toInt())
        buf.putInt(i1 + 40, 0xFF00_00FF.toInt())
        buf.putInt(i1 + 44, 0xFFFF_8800.toInt())
        buf.putFloat(i1 + 48, 1f)
        buf.putFloat(i1 + 52, 1.5f)
        buf.putFloat(i1 + 56, 2f)
        buf.putFloat(i1 + 60, 0.5f)

        // Item 2: INLINE_TEXT (tag 12) with rtl (bit 16) and appendEllipsis (bit 17)
        val i2 = i1 + 64
        buf.putInt(i2, 12)
        buf.putInt(i2 + 4, 2 or (1 shl 16) or (1 shl 17))
        buf.putFloat(i2 + 16, 18.5f)
        buf.putFloat(i2 + 20, 5f)
        buf.putFloat(i2 + 24, 24f)
        buf.putFloat(i2 + 28, 18f)
        buf.putFloat(i2 + 32, 19f) // baseline
        buf.putFloat(i2 + 36, 14f) // ascent
        buf.putFloat(i2 + 40, 4f) // descent
        buf.putInt(i2 + 52, 1) // utf16Start
        buf.putInt(i2 + 56, 4) // utf16End
        buf.putInt(i2 + 60, 1) // line

        // Record 2: plain OP_APPLY_PAINT with count = 1 (FILL only) must clear reused inline lists
        at = 8 + 224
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
        assertEquals(0xFFFF_0000.toInt(), box.borderColorTop)
        assertEquals(0xFF00_FF00.toInt(), box.borderColorRight)
        assertEquals(0xFF00_00FF.toInt(), box.borderColorBottom)
        assertEquals(0xFFFF_8800.toInt(), box.borderColorLeft)
        assertEquals(1f, box.borderTop, 1e-5f)
        assertEquals(1.5f, box.borderRight, 1e-5f)
        assertEquals(2f, box.borderBottom, 1e-5f)
        assertEquals(0.5f, box.borderLeft, 1e-5f)
        assertEquals(0, box.borderStyleTop)
        assertEquals(1, box.borderStyleRight)
        assertEquals(2, box.borderStyleBottom)
        assertEquals(0, box.borderStyleLeft)
        assertEquals(6f, box.radiusTl, 1e-5f)
        assertEquals(1f, box.opacity, 1e-5f)
        assertFalse(box.borderIsRing)

        assertEquals(1, first.inlineFragments.size)
        val frag = first.inlineFragments[0]
        assertEquals(2, frag.runIndex)
        assertTrue(frag.rtl)
        assertTrue(frag.appendEllipsis)
        assertEquals(19f, frag.baseline, 1e-5f)
        assertEquals(1, frag.utf16Start)
        assertEquals(4, frag.utf16End)
        assertEquals(1, frag.line)

        val second = (calls[1] as DecodedBatchOp.ApplyPaint).visual
        assertTrue(second.inlineBoxes.isEmpty())
        assertTrue(second.inlineFragments.isEmpty())
    }

    @Test
    fun bakeBoxVisualApplyInlineBoxHandlesWrappedRoundedAndSplitColorsAndDashedBorders() {
        // Wrapped rounded pill: right border suppressed (0), semi-transparent red, radius 6dp @ 2x density
        val wrappedPill = BakeInlineBoxPaint(
            x = 0f, y = 0f, w = 50f, h = 24f,
            bgArgb = 0xFFFF_F3B0.toInt(),
            borderColorTop = 0x80FF_0000.toInt(),
            borderColorRight = 0,
            borderColorBottom = 0x80FF_0000.toInt(),
            borderColorLeft = 0x80FF_0000.toInt(),
            borderTop = 2f, borderRight = 0f, borderBottom = 2f, borderLeft = 2f,
            borderStyleTop = 0, borderStyleRight = 3, borderStyleBottom = 0, borderStyleLeft = 0,
            radiusTl = 6f, radiusTr = 0f, radiusBr = 0f, radiusBl = 6f,
            opacity = 1f, backgroundClip = 0, borderIsRing = false,
        )
        val visual = BakeBoxVisual()
        visual.applyInlineBox(wrappedPill, 2f)
        assertTrue(visual.hasBg)
        assertTrue(visual.hasBorder)
        // Right side is 0 -> unequal triggers BakeBoxVisual's single EVEN_ODD rounded ring path.
        assertTrue(visual.unequal)
        assertFalse(visual.splitBorder)
        assertEquals(0b1101, visual.borderSidesMask)
        // Inner contour TL radii = (6*2 - 2*2) = 8px; TR radii = 0px.
        assertEquals(8f, visual.contour[0], 1e-5f)
        assertEquals(8f, visual.contour[1], 1e-5f)
        assertEquals(0f, visual.contour[2], 1e-5f)

        // 4 distinct per-side colors + dashed style
        val splitDashed = wrappedPill.copy(
            borderColorTop = 0xFFFF_0000.toInt(),
            borderColorRight = 0xFF00_FF00.toInt(),
            borderColorBottom = 0xFF00_00FF.toInt(),
            borderColorLeft = 0xFFFF_8800.toInt(),
            borderRight = 2f,
            borderStyleTop = 1, borderStyleRight = 1, borderStyleBottom = 1, borderStyleLeft = 1,
        )
        val splitVisual = BakeBoxVisual()
        splitVisual.applyInlineBox(splitDashed, 1f)
        assertTrue(splitVisual.splitBorder)
        assertEquals(1, splitVisual.borderStyleKind)
        assertEquals(0xFFFF_0000.toInt(), splitVisual.colors[0])
        assertEquals(0xFF00_FF00.toInt(), splitVisual.colors[1])
        assertEquals(0xFF00_00FF.toInt(), splitVisual.colors[2])
        assertEquals(0xFFFF_8800.toInt(), splitVisual.colors[3])
    }

    @Test
    fun sliceInlineFragmentTextPreservesEmojiSurrogatesAndEllipsis() {
        val text = "Hi 😀 world"
        // UTF-16: "Hi "(0..3), "😀"(3..5), " world"(5..11)
        assertEquals("😀", sliceInlineFragmentText(text, 3, 5, false))
        assertEquals("Hi 😀…", sliceInlineFragmentText(text, 0, 5, true))
        assertEquals("", sliceInlineFragmentText(text, 5, 2, false))
        assertEquals("", sliceInlineFragmentText(text, 0, 99, true))
    }

    @Test
    fun scaleInlineAlphaAndTypographyHelpersPreserveOpacityUnderlineAndTabularNums() {
        assertEquals(0x80FF_1122.toInt(), scaleInlineAlpha(0xFFFF_1122.toInt(), 0.5f))
        assertEquals(0x40FF_1122.toInt(), scaleInlineAlpha(0x80FF_1122.toInt(), 0.5f))
        assertEquals("\"tnum\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_TABULAR))
        val ul = computeUnderlineRectPx(baselinePx = 20f, fontSizePx = 16f, explicitOffsetCssPx = 6f, density = 2f)
        // Explicit 6dp offset @ 2x = 12px below baseline 20px -> topPx ~ 32px.
        assertTrue("expected explicit underline offset >= 31px, got ${ul.topPx}", ul.topPx >= 31f)
    }
}
