package com.bakenative

import android.graphics.Canvas
import android.text.TextPaint
import java.nio.ByteBuffer

private const val STRIDE = 5

/** One full paint replaces every range. No reference to the JNI buffer or old text escapes. */
internal fun BakeText.setPlainRanges(bytes: ByteBuffer?, start: Int, count: Int) {
    plainCount = 0
    if (bytes == null || count == 0) return
    if (count == 1 && bytes.getInt(start + 4) and (1 shl 19) != 0) {
        // Core found one complete LTR line. Use the existing direct single-line draw.
        plainCount = -1
        return
    }
    val needed = 1 + STRIDE * count
    val old = plainRanges
    val ranges = if (old != null && old.size >= needed) old else IntArray(needed).also { plainRanges = it }
    var lines = 0
    var at = start
    var i = 1
    repeat(count) {
        ranges[i++] = bytes.getInt(at + 52)
        ranges[i++] = bytes.getInt(at + 56)
        ranges[i++] = (bytes.getFloat(at + 16) * density).toRawBits()
        ranges[i++] = (bytes.getFloat(at + 32) * density).toRawBits()
        ranges[i++] = bytes.getInt(at + 4) and (1 shl 16)
        lines = maxOf(lines, bytes.getInt(at + 60) + 1)
        at += 64
    }
    ranges[0] = lines
    plainCount = count
}

internal fun BakeText.drawPlainRanges(canvas: Canvas) {
    val ranges = plainRanges ?: return
    refreshFontIfNeeded()
    val value = textValue
    val shader = paint.shader
    // Match the solid foreground of #441's fragment paint, including glyph coverage.
    paint.shader = null
    try {
        var i = 1
        repeat(plainCount) {
            val start = ranges[i++]
            val end = ranges[i++]
            val x = Float.fromBits(ranges[i++])
            val y = Float.fromBits(ranges[i++])
            val rtl = ranges[i++] != 0
            if (start < 0 || start >= end || end > value.length) return@repeat
            // #441 shaped each slice in isolation. Preserve exactly those context
            // boundaries, using the API 23 CharSequence overload, including on Pie.
            if (textShadows.isNotEmpty()) {
                val sp = shadowPaint ?: TextPaint(paint).also { shadowPaint = it }
                drawBakeTextShadows(canvas, textShadows, paint, sp) { c, p, ox, oy ->
                    c.drawTextRun(value, start, end, start, end, x + ox, y + oy, rtl, p)
                }
            }
            canvas.drawTextRun(value, start, end, start, end, x, y, rtl, paint)
        }
    } finally {
        paint.shader = shader
    }
}
