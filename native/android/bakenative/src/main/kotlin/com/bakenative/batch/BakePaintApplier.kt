package com.bakenative.batch

import com.bakenative.BakeInlineBoxPaint
import com.bakenative.BakeInlineTextFragment
import com.bakenative.unpackLayoutUnit
import java.nio.ByteBuffer

/** The first pass checks record sizes and indirect references only. The
 * second consumes the payload into one borrowed, reusable drawing state. */
internal class BakePaintApplier {
    private val state = DecodedPaint()
    private val boxPool = ArrayList<BakeInlineBoxPaint>()
    private val fragmentPool = ArrayList<BakeInlineTextFragment>()

    fun record(bytes: ByteBuffer, at: Int, limit: Int, sink: BakeBatchSink?): Int {
        val view = bytes.wide(at + 8)
        val start = at + 32
        when (bytes.getInt(at + 4)) {
            OP_SET_FRAME -> {
                sink?.setFrame(view, bytes.getFloat(at+16), bytes.getFloat(at+20), bytes.getFloat(at+24), bytes.getFloat(at+28))
                return start
            }
            OP_INSERT_CHILD -> {
                require(limit - start >= 64)
                val index = bytes.getInt(at + 16)
                require(index >= 0)
                if (bytes.getInt(start) in 6..8 && sink != null) {
                    item(bytes, start, start + 64)
                    sink.insertChild(view, state.slotId, index)
                }
                return start + 64
            }
            OP_APPLY_PAINT -> Unit
            else -> throw IllegalArgumentException("Unknown direct record")
        }
        val count = bytes.getInt(at + 16)
        val size = bytes.getInt(at + 20)
        require(count >= 0 && size >= 0 && size % 4 == 0 && start + count * 64L + size <= limit)
        val content = start + count * 64
        if (sink == null) {
            var p = start
            while (p < content) {
                val tag = bytes.getInt(p)
                if (tag in 6..8) require(bytes.wide(p + 32) == view)
                if (tag == 5) {
                    val offset = bytes.getInt(p + 48)
                    val stops = bytes.getInt(p + 52)
                    require(offset >= 0 && offset % 4 == 0 && stops in 2..4 && offset + stops * 8L <= size)
                }
                p += 64
            }
        } else {
            val flags = bytes.getInt(at + 28)
            state.opacity = bytes.getFloat(at + 24)
            state.flat = flags and 0x20000 != 0
            state.propertiesOnly = count == 0
            state.overflowClip = flags and 0x10000 != 0
            state.backgroundClip = 0
            state.split = false
            state.activeSide = 0
            state.borderCurve = flags and 11 // child order already includes positioned zero
            state.bgArgb = 0
            state.borderWidth = 0f
            state.borderArgb = 0
            state.borderStyle = 0
            state.borderWidths.clear()
            state.radius.clear()
            state.radiusY.clear()
            state.contour.fill(0f)
            state.joins.fill(0f)
            state.stroke.clear()
            state.unequal = false
            state.dash = 0f
            state.gap = 0f
            state.shadow.colorArgb = 0
            state.shadow.elevation = 0f
            state.shadow.opacity = 0f
            state.gradient.stopCount = 0
            state.slot = 0
            state.slotId = 0
            state.inlineBoxes.clear()
            state.inlineFragments.clear()
            var p = start
            while (p < content) {
                item(bytes, p, content)
                p += 64
            }
            sink.applyPaint(view, state)
        }
        return content + size
    }

    /** Adds the next object of `pool`. Its old values are still in it. */
    private inline fun <T> ArrayList<T>.borrow(pool: ArrayList<T>, make: () -> T): T {
        if (size == pool.size) pool.add(make())
        val item = pool[size]
        add(item)
        return item
    }

    private fun ByteBuffer.wide(p: Int) =
        (getInt(p).toLong() and 0xffffffffL) or (getInt(p + 4).toLong() shl 32)

    private fun FloatQuad.clear() {
        first = 0f
        second = 0f
        third = 0f
        fourth = 0f
    }

    private fun ByteBuffer.quad(p: Int, out: FloatQuad) {
        out.first = getFloat(p)
        out.second = getFloat(p + 4)
        out.third = getFloat(p + 8)
        out.fourth = getFloat(p + 12)
    }

    private fun item(bytes: ByteBuffer, at: Int, content: Int) {
        val p = at + 32
        when (val tag = bytes.getInt(at)) {
            1 -> {
                state.bgArgb = bytes.getInt(p)
                val flags = bytes.getInt(at + 4)
                state.unequal = flags and 1 != 0
                state.backgroundClip = (flags ushr 1) and 1
                state.split = flags and 4 != 0
                state.borderStyle = (flags ushr 8) and 255
                state.activeSide = (flags ushr 16) and 3
                state.borderWidth = bytes.getFloat(p + 28)
                bytes.quad(p + 4, state.stroke)
                state.dash = bytes.getFloat(p + 20)
                state.gap = bytes.getFloat(p + 24)
            }
            9 -> for (i in 0..7) state.contour[i] = bytes.getFloat(p + i * 4)
            2 -> {
                bytes.quad(p + 16, state.borderWidths)
                state.borderArgb = bytes.getInt(p + 4 * state.activeSide)
                state.borderColors.first = bytes.getInt(p)
                state.borderColors.second = bytes.getInt(p + 4)
                state.borderColors.third = bytes.getInt(p + 8)
                state.borderColors.fourth = bytes.getInt(p + 12)
            }
            3 -> {
                state.radius.first = bytes.getFloat(p)
                state.radiusY.first = bytes.getFloat(p + 4)
                state.radius.second = bytes.getFloat(p + 8)
                state.radiusY.second = bytes.getFloat(p + 12)
                state.radius.third = bytes.getFloat(p + 16)
                state.radiusY.third = bytes.getFloat(p + 20)
                state.radius.fourth = bytes.getFloat(p + 24)
                state.radiusY.fourth = bytes.getFloat(p + 28)
            }
            4 -> {
                val shadow = state.shadow
                shadow.colorArgb = bytes.getInt(at + 4)
                shadow.offsetX = bytes.getFloat(p + 4)
                shadow.offsetY = bytes.getFloat(p + 8)
                shadow.radius = bytes.getFloat(p + 12)
                shadow.opacity = bytes.getFloat(p + 24)
                shadow.elevation = bytes.getFloat(p + 28)
            }
            5 -> {
                bytes.quad(p, state.endpoints)
                val offset = content + bytes.getInt(p + 16)
                val g = state.gradient
                g.stopCount = bytes.getInt(p + 20)
                g.stops.first = bytes.getFloat(offset)
                g.colors.first = bytes.getInt(offset + 4)
                g.stops.second = bytes.getFloat(offset + 8)
                g.colors.second = bytes.getInt(offset + 12)
                if (g.stopCount >= 3) {
                    g.stops.third = bytes.getFloat(offset + 16)
                    g.colors.third = bytes.getInt(offset + 20)
                }
                if (g.stopCount == 4) {
                    g.stops.fourth = bytes.getFloat(offset + 24)
                    g.colors.fourth = bytes.getInt(offset + 28)
                }
            }
            6, 7, 8 -> {
                state.slot = tag
                state.slotId = bytes.wide(p)
                bytes.quad(at + 16, state.box)
            }
            11 -> {
                val flags = bytes.getInt(at + 4)
                val tb = bytes.getInt(p + 24)
                val rl = bytes.getInt(p + 28)
                val bt = unpackLayoutUnit(tb)
                val br = unpackLayoutUnit(rl)
                val bb = unpackLayoutUnit(tb ushr 16)
                val bl = unpackLayoutUnit(rl ushr 16)
                val bc = bytes.getInt(p + 4)
                val bs = flags and 0x0F
                with(state.inlineBoxes.borrow(boxPool) { BakeInlineBoxPaint() }) {
                    x = bytes.getFloat(at + 16)
                    y = bytes.getFloat(at + 20)
                    w = bytes.getFloat(at + 24)
                    h = bytes.getFloat(at + 28)
                    bgArgb = bytes.getInt(p)
                    borderColorTop = if (bt > 0f) bc else 0
                    borderColorRight = if (br > 0f) bc else 0
                    borderColorBottom = if (bb > 0f) bc else 0
                    borderColorLeft = if (bl > 0f) bc else 0
                    borderTop = bt
                    borderRight = br
                    borderBottom = bb
                    borderLeft = bl
                    borderStyle = bs
                    radiusTl = bytes.getFloat(p + 8)
                    radiusTr = bytes.getFloat(p + 12)
                    radiusBr = bytes.getFloat(p + 16)
                    radiusBl = bytes.getFloat(p + 20)
                    opacity = ((flags ushr 8) and 0xFF).toFloat() / 255f
                    backgroundClip = (flags ushr 16) and 1
                    borderIsRing = (flags and (1 shl 17)) != 0
                    joinTlX = 0f; joinTlY = 0f; joinTrX = 0f; joinTrY = 0f
                    joinBrX = 0f; joinBrY = 0f; joinBlX = 0f; joinBlY = 0f
                }
            }
            14 -> if (state.inlineBoxes.isEmpty()) {
                for (i in 0..7) state.joins[i] = bytes.getFloat(p + i * 4)
            } else {
                with(state.inlineBoxes.last()) {
                    joinTlX = bytes.getFloat(p)
                    joinTlY = bytes.getFloat(p + 4)
                    joinTrX = bytes.getFloat(p + 8)
                    joinTrY = bytes.getFloat(p + 12)
                    joinBrX = bytes.getFloat(p + 16)
                    joinBrY = bytes.getFloat(p + 20)
                    joinBlX = bytes.getFloat(p + 24)
                    joinBlY = bytes.getFloat(p + 28)
                }
            }
            12 -> {
                val flags = bytes.getInt(at + 4)
                with(state.inlineFragments.borrow(fragmentPool) { BakeInlineTextFragment() }) {
                    x = bytes.getFloat(at + 16)
                    y = bytes.getFloat(at + 20)
                    w = bytes.getFloat(at + 24)
                    h = bytes.getFloat(at + 28)
                    runIndex = flags and 0xFFFF
                    rtl = (flags and (1 shl 16)) != 0
                    isEllipsis = (flags and (1 shl 17)) != 0
                    baseline = bytes.getFloat(p)
                    ascent = bytes.getFloat(p + 4)
                    descent = bytes.getFloat(p + 8)
                    utf16Start = bytes.getInt(p + 20)
                    utf16End = bytes.getInt(p + 24)
                    line = bytes.getInt(p + 28)
                }
            }
            13 -> {
                if (state.inlineBoxes.isNotEmpty()) {
                    val f = bytes.getInt(at + 4)
                    val styleByte = when {
                        (f and 0xFF) != 3 -> f and 0xFF
                        ((f ushr 8) and 0xFF) != 3 -> (f ushr 8) and 0xFF
                        ((f ushr 16) and 0xFF) != 3 -> (f ushr 16) and 0xFF
                        else -> (f ushr 24) and 0xFF
                    }
                    with(state.inlineBoxes.last()) {
                        borderColorTop = bytes.getInt(p)
                        borderColorRight = bytes.getInt(p + 4)
                        borderColorBottom = bytes.getInt(p + 8)
                        borderColorLeft = bytes.getInt(p + 12)
                        borderTop = bytes.getFloat(p + 16)
                        borderRight = bytes.getFloat(p + 20)
                        borderBottom = bytes.getFloat(p + 24)
                        borderLeft = bytes.getFloat(p + 28)
                        borderStyle = styleByte
                    }
                }
            }
        }
    }
}
