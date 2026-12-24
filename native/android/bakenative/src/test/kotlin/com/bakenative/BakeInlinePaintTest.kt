package com.bakenative

import com.bakenative.batch.BakeCommitBatchDecoder
import com.bakenative.batch.DecodedBatchOp
import com.bakenative.batch.RecordingBatchSink
import java.io.File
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
        val totalPrefix = 8 + 224 + 96
        val buf = ByteBuffer.allocateDirect(totalPrefix).order(ByteOrder.nativeOrder())
        buf.put(0, 254.toByte())
        buf.putInt(4, totalPrefix)

        // Record 1: OP_APPLY_PAINT (tag 6) at seq 0, view 7, count = 3, content_bytes = 0
        var at = 8
        buf.putInt(at, 0)
        buf.putInt(at + 4, 6)
        buf.putInt(at + 8, 7)
        buf.putInt(at + 12, 0)
        buf.putInt(at + 16, 3)
        buf.putInt(at + 20, 0)
        buf.putFloat(at + 24, 1f)
        buf.putInt(at + 28, 0)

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

        // Item 1: INLINE_BOX_BORDER (tag 13) carrying 4 per-side colors, widths, dashed style (1)
        val i1 = i0 + 64
        buf.putInt(i1, 13)
        buf.putInt(i1 + 4, 1 or (1 shl 8) or (1 shl 16) or (1 shl 24))
        buf.putInt(i1 + 32, 0xFFFF_0000.toInt())
        buf.putInt(i1 + 36, 0xFF00_FF00.toInt())
        buf.putInt(i1 + 40, 0xFF00_00FF.toInt())
        buf.putInt(i1 + 44, 0xFFFF_8800.toInt())
        buf.putFloat(i1 + 48, 1f)
        buf.putFloat(i1 + 52, 1.5f)
        buf.putFloat(i1 + 56, 2f)
        buf.putFloat(i1 + 60, 0.5f)

        // Item 2: INLINE_TEXT (tag 12) with rtl (bit 16) and core-positioned isEllipsis (bit 17)
        val i2 = i1 + 64
        buf.putInt(i2, 12)
        buf.putInt(i2 + 4, 2 or (1 shl 16) or (1 shl 17))
        buf.putFloat(i2 + 16, 18.5f)
        buf.putFloat(i2 + 20, 5f)
        buf.putFloat(i2 + 24, 12f)
        buf.putFloat(i2 + 28, 18f)
        buf.putFloat(i2 + 32, 19f)
        buf.putFloat(i2 + 36, 14f)
        buf.putFloat(i2 + 40, 4f)
        buf.putInt(i2 + 52, 0)
        buf.putInt(i2 + 56, 0)
        buf.putInt(i2 + 60, 1)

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
        assertEquals(1, box.borderStyle)
        assertEquals(6f, box.radiusTl, 1e-5f)
        assertEquals(1f, box.opacity, 1e-5f)
        assertFalse(box.borderIsRing)

        assertEquals(1, first.inlineFragments.size)
        val frag = first.inlineFragments[0]
        assertEquals(2, frag.runIndex)
        assertTrue(frag.rtl)
        assertTrue(frag.isEllipsis)
        assertEquals(19f, frag.baseline, 1e-5f)
        assertEquals(1, frag.line)

        val second = (calls[1] as DecodedBatchOp.ApplyPaint).visual
        assertTrue(second.inlineBoxes.isEmpty())
        assertTrue(second.inlineFragments.isEmpty())
    }

    /** The core's own test writes this file, so a field that moves on one side fails there or here. */
    @Test
    fun inlineItemsAreReadInTheOrderTheCoreWrites() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "native/rust/crates/bake-host/fixtures/inline-paint-items.txt") }.first { it.isFile }
        val words = file.readLines().filter { !it.startsWith("#") }
            .flatMap { line -> line.trim().split(" ").map { it.toUInt(16).toInt() } }
        assertEquals(8 * 16, words.size)

        // One OP_APPLY_PAINT (6) for view 7, as in the test above.
        val end = 8 + 32 + words.size * 4
        val buf = ByteBuffer.allocateDirect(end).order(ByteOrder.nativeOrder())
        buf.put(0, 254.toByte())
        buf.putInt(4, end)
        buf.putInt(8 + 4, 6)
        buf.putInt(8 + 8, 7)
        buf.putInt(8 + 16, 8)
        buf.putFloat(8 + 24, 1f)
        words.forEachIndexed { i, word -> buf.putInt(8 + 32 + i * 4, word) }
        val calls = mutableListOf<DecodedBatchOp>()
        BakeCommitBatchDecoder(RecordingBatchSink(calls)).decode(buf, end, 0, 0, 0, 0, null)

        val visual = (calls.single() as DecodedBatchOp.ApplyPaint).visual
        val split = BakeInlineBoxPaint(
            x = 14.5f, y = 3.25f, w = 37f, h = 30.5f,
            bgArgb = 0xFFEE_F0F4.toInt(),
            borderColorTop = 0xFFFF_0000.toInt(),
            borderColorRight = 0xFF00_FF00.toInt(),
            borderColorBottom = 0xFF00_00FF.toInt(),
            borderColorLeft = 0xFFFF_8800.toInt(),
            borderTop = 1f, borderRight = 1.5f, borderBottom = 2f, borderLeft = 0.5f,
            borderStyle = 1, // Android draws all sides in the style of the first one.
            radiusTl = 6f, radiusTr = 7f, radiusBr = 8f, radiusBl = 9f,
            opacity = 51f / 255f, backgroundClip = 1, borderIsRing = true,
        )
        val plain = BakeInlineBoxPaint(
            x = 60f, y = 5f, w = 48f, h = 22f,
            bgArgb = 0x8011_2233.toInt(),
            borderColorTop = 0xFF44_5566.toInt(),
            borderColorRight = 0xFF44_5566.toInt(),
            borderColorBottom = 0xFF44_5566.toInt(),
            borderColorLeft = 0xFF44_5566.toInt(),
            borderTop = 3f, borderRight = 4f, borderBottom = 5f, borderLeft = 6f,
            borderStyle = 2,
            radiusTl = 1f, radiusTr = 2f, radiusBr = 3f, radiusBl = 4f,
            opacity = 1f, backgroundClip = 0, borderIsRing = false,
        )
        val joined = split.copy(
            x = 70f, y = 8f, w = 48f, h = 40f, bgArgb = INSIDE, borderStyle = 0,
            opacity = 1f, backgroundClip = 0, borderIsRing = false,
            joinTlX = 1.0382025f, joinTlY = 2.076405f, joinTrX = 2.0245502f, joinTrY = 1.3497001f,
            joinBrX = 1.5684884f, joinBrY = 2.091318f, joinBlX = 0.94718945f, joinBlY = 3.7887578f,
        )
        assertEquals(listOf(split, plain, joined), visual.inlineBoxes)
        val text = BakeInlineTextFragment(
            x = 20f, y = 6f, w = 25f, h = 18f, runIndex = 3, rtl = true, isEllipsis = false,
            baseline = 19f, ascent = 14f, descent = 4f, utf16Start = 1, utf16End = 5, line = 7,
        )
        val ellipsis = BakeInlineTextFragment(
            x = 45f, y = 30f, w = 16f, h = 24f, runIndex = 4, rtl = false, isEllipsis = true,
            baseline = 43f, ascent = 13f, descent = 3f, utf16Start = 6, utf16End = 11, line = 8,
        )
        assertEquals(listOf(text, ellipsis), visual.inlineFragments)
    }

    @Test
    fun bakeBoxVisualApplyInlineBoxHandlesWrappedRoundedAndSplitColorsAndDashedBorders() {
        val wrappedPill = BakeInlineBoxPaint(
            x = 0f, y = 0f, w = 50f, h = 24f,
            bgArgb = 0xFFFF_F3B0.toInt(),
            borderColorTop = 0x80FF_0000.toInt(),
            borderColorRight = 0,
            borderColorBottom = 0x80FF_0000.toInt(),
            borderColorLeft = 0x80FF_0000.toInt(),
            borderTop = 2f, borderRight = 0f, borderBottom = 2f, borderLeft = 2f,
            borderStyle = 0,
            radiusTl = 6f, radiusTr = 0f, radiusBr = 0f, radiusBl = 6f,
            opacity = 1f, backgroundClip = 0, borderIsRing = false,
        )
        val visual = BakeBoxVisual()
        visual.applyInlineBox(wrappedPill, 2f)
        assertTrue(visual.hasBg)
        assertTrue(visual.hasBorder)
        assertTrue(visual.unequal)
        assertFalse(visual.splitBorder)
        assertEquals(0b1101, visual.borderSidesMask)
        assertEquals(8f, visual.contour[0], 1e-5f)
        assertEquals(8f, visual.contour[1], 1e-5f)
        assertEquals(0f, visual.contour[2], 1e-5f)

        val splitDashed = wrappedPill.copy(
            borderColorTop = 0xFFFF_0000.toInt(),
            borderColorRight = 0xFF00_FF00.toInt(),
            borderColorBottom = 0xFF00_00FF.toInt(),
            borderColorLeft = 0xFFFF_8800.toInt(),
            borderRight = 2f,
            borderStyle = 1,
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
    fun boxOnlyUpdateRebuildsOnlyBoxesWithoutReshapingTextAndTracksLongFontGeneration() {
        val tracker = InlineCacheTracker()
        val gen0: Long = 10L
        // Initial paint with both boxes and fragments prepares each once.
        tracker.onPaintUpdated(boxesChanged = true, fragmentsChanged = true, hasInlinePaint = true)
        assertTrue(tracker.consumeBoxesDirty())
        assertTrue(tracker.consumeTextDirty(gen0))
        assertEquals(1, tracker.boxPrepareCount)
        assertEquals(1, tracker.textPrepareCount)

        // Repeated draws with no changes rebuild neither.
        assertFalse(tracker.consumeBoxesDirty())
        assertFalse(tracker.consumeTextDirty(gen0))

        // Box-only animation frame (e.g. background color transition): rebuilds ONLY boxes, never text!
        tracker.onPaintUpdated(boxesChanged = true, fragmentsChanged = false, hasInlinePaint = true)
        assertTrue(tracker.consumeBoxesDirty())
        assertFalse(tracker.consumeTextDirty(gen0))
        assertEquals(2, tracker.boxPrepareCount)
        assertEquals(1, tracker.textPrepareCount)

        // Font generation bump (Long) rebuilds text only, never boxes!
        val gen1: Long = 1L shl 33
        assertFalse(tracker.consumeBoxesDirty())
        assertTrue(tracker.consumeTextDirty(gen1))
        assertEquals(2, tracker.boxPrepareCount)
        assertEquals(2, tracker.textPrepareCount)
    }

    @Test
    fun tallInlinePillPreservesUnclippedGeometryBeyondFirstAndLastLineBounds() {
        val tallPill = BakeInlineBoxPaint(
            x = 8f, y = -3f, w = 44f, h = 28f,
            bgArgb = 0xFFEE_F6FF.toInt(),
            borderColorTop = 0xFF0A_84FF.toInt(),
            borderColorRight = 0xFF0A_84FF.toInt(),
            borderColorBottom = 0xFF0A_84FF.toInt(),
            borderColorLeft = 0xFF0A_84FF.toInt(),
            borderTop = 1f, borderRight = 1f, borderBottom = 1f, borderLeft = 1f,
            borderStyle = 0,
            radiusTl = 4f, radiusTr = 4f, radiusBr = 4f, radiusBl = 4f,
            opacity = 1f, backgroundClip = 0, borderIsRing = false,
        )
        val visual = BakeBoxVisual()
        visual.applyInlineBox(tallPill, 2f)
        assertFalse("tall inline pill must not force overflowClip", visual.overflowClip)
        val prepared = PreparedInlineBox(visual, tallPill.x * 2f, tallPill.y * 2f, tallPill.w * 2f, tallPill.h * 2f)
        assertEquals(-6f, prepared.yPx, 1e-5f)
        assertEquals(56f, prepared.hPx, 1e-5f)
    }

    @Test
    fun sliceInlineFragmentTextPreservesEmojiSurrogatesAndCoreEllipsis() {
        val text = "Hi 😀 world"
        assertEquals("😀", sliceInlineFragmentText(text, 3, 5, false))
        assertEquals("…", sliceInlineFragmentText(text, 0, 0, true))
        assertEquals("…", sliceInlineFragmentText("", 0, 0, true))
        assertEquals("", sliceInlineFragmentText(text, 5, 2, false))
        assertEquals("", sliceInlineFragmentText(text, 0, 99, false))
    }

    @Test
    fun ellipsisFragmentResolvesBlockStyleRunOnLineBaselineNotCutSpanStyle() {
        val runs = listOf(
            BakeInlineRun("RedBig", "", 0xFFFF_0000.toInt(), 24f, 700, false, 0, 0f, 28f),
            BakeInlineRun("", "", 0xFF11_2233.toInt(), 16f, 400, false, 0, 0f, 22f),
        )
        val ellFrag = BakeInlineTextFragment(
            x = 56f, y = 10f, w = 12f, h = 18f,
            runIndex = 1, rtl = false, isEllipsis = true,
            baseline = 26f, ascent = 13f, descent = 4f,
            utf16Start = 0, utf16End = 0, line = 0,
        )
        val ellRun = runs[ellFrag.runIndex]
        assertEquals("…", sliceInlineFragmentText(ellRun.text, ellFrag.utf16Start, ellFrag.utf16End, ellFrag.isEllipsis))
        assertEquals(16f, ellRun.fontSizeDp, 1e-5f)
        assertEquals(400, ellRun.weight)
        assertEquals(0xFF11_2233.toInt(), ellRun.argb)
        assertEquals(26f, ellFrag.baseline, 1e-5f)
    }

    @Test
    fun scaleInlineAlphaAndTypographyHelpersPreserveOpacityUnderlineAndTabularNums() {
        assertEquals(0x80FF_1122.toInt(), scaleInlineAlpha(0xFFFF_1122.toInt(), 0.5f))
        assertEquals(0x40FF_1122.toInt(), scaleInlineAlpha(0x80FF_1122.toInt(), 0.5f))
        assertEquals("\"tnum\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_TABULAR))
        val ul = computeUnderlineRectPx(baselinePx = 20f, fontSizePx = 16f, explicitOffsetCssPx = 6f, density = 2f)
        assertTrue("expected explicit underline offset >= 31px, got ${ul.topPx}", ul.topPx >= 31f)
    }
}
