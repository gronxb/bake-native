package com.bakenative

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal const val TOP = 0xFFFF0000.toInt()
internal const val RIGHT = 0xFF00FF00.toInt()
internal const val BOTTOM = 0xFF0000FF.toInt()
internal const val LEFT = 0xFFFF00FF.toInt()
internal const val INSIDE = 0xFFFFFF00.toInt()

/** The paint record the core writes for one box of 100 x 60 with a color per side, for the decoder of the batch. */
internal class BorderPaintBatch(private val widths: FloatArray, private val radii: FloatArray, private val joins: FloatArray) {
    /** As a box in the text of view 7. */
    fun inline(): ByteBuffer = record(3) { item ->
        item(11, (255 shl 8) or (0xF shl 4) or (1 shl 18), 4) {
            putInt(INSIDE).putInt(TOP)
            radii.forEach { putFloat(it) }
            putInt(units(0) or (units(2) shl 16)).putInt(units(1) or (units(3) shl 16))
        }
        item(13, 0, 4) { sides() }
        item(14, 0, 4) { joins.forEach { putFloat(it) } }
    }

    /** As the border of view 7 itself. */
    fun block(): ByteBuffer = record(5) { item ->
        item(3, 0, 0) { radii.forEach { putFloat(it).putFloat(it) } }
        // A color per side (4), unequal widths (1), and all four sides solid.
        item(1, 4 or (if (widths.any { it != widths[0] }) 1 else 0) or (0xF0 shl 8), 0) {
            putInt(INSIDE)
            repeat(6) { putFloat(0f) }
            putFloat(widths.max())
        }
        item(2, 0, 0) { sides() }
        item(9, 0, 0) {
            val (t, r, b, l) = widths
            val near = floatArrayOf(l, t, r, t, r, b, l, b)
            near.forEachIndexed { i, width -> putFloat((radii[i / 2] - width).coerceAtLeast(0f)) }
        }
        item(14, 0, 0) { joins.forEach { putFloat(it) } }
    }

    private fun units(side: Int) = (widths[side] * 64).toInt()

    private fun ByteBuffer.sides() {
        putInt(TOP).putInt(RIGHT).putInt(BOTTOM).putInt(LEFT)
        widths.forEach { putFloat(it) }
    }

    private fun record(count: Int, write: ByteBuffer.((Int, Int, Int, ByteBuffer.() -> Unit) -> Unit) -> Unit): ByteBuffer {
        val size = 8 + 32 + count * 64
        val bytes = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder())
        bytes.put(0, 254.toByte()).putInt(4, size)
        bytes.putInt(12, 6).putLong(16, 7L).putInt(24, count).putFloat(32, 1f)
        var at = 40
        bytes.write { tag, flags, origin, payload ->
            bytes.putInt(at, tag).putInt(at + 4, flags)
            bytes.putFloat(at + 16, origin.toFloat()).putFloat(at + 20, origin.toFloat())
            bytes.putFloat(at + 24, 100f).putFloat(at + 28, 60f)
            bytes.position(at + 32)
            bytes.payload()
            at += 64
        }
        bytes.rewind()
        return bytes
    }

    companion object {
        /** 10 px on every side, radius 30: the inner curve is a circle of 20, met 20 - 20 / sqrt(2) further in. */
        val EQUAL = BorderPaintBatch(FloatArray(4) { 10f }, FloatArray(4) { 30f }, FloatArray(8) { 5.858f })

        /** The first piece of a broken line: no right side, whose edge the top and the bottom share. */
        val CUT = BorderPaintBatch(
            floatArrayOf(10f, 0f, 10f, 10f), floatArrayOf(30f, 0f, 0f, 30f),
            floatArrayOf(5.858f, 5.858f, 0f, 20f, 0f, 20f, 5.858f, 5.858f),
        )
    }
}
