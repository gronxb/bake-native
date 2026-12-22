package com.bakenative

import java.nio.ByteBuffer

/** What an OpenType file says about itself: its weight, whether it is italic and the characters it has. */
internal class BakeFontFile(
    val weight: Int,
    val italic: Boolean,
    private val starts: IntArray,
    private val ends: IntArray,
) {
    fun covers(codePoint: Int): Boolean {
        val at = starts.binarySearch(codePoint)
        if (at >= 0) return true
        val before = -at - 2
        return before >= 0 && codePoint <= ends[before]
    }
}

/**
 * Reads the `cmap` and `OS/2` tables, of the first font in a collection: Android opens a font file at index
 * 0. Null for a file that is damaged or has no Unicode `cmap`. The ranges must be in ascending order, as
 * OpenType requires: [BakeFontFile.covers] searches them, and it bounds the time a damaged file can take.
 */
internal fun readBakeFontFile(data: ByteBuffer): BakeFontFile? = try {
    val tables = HashMap<Int, Int>()
    val font = if (data.getInt(0) == COLLECTION) data.getInt(12) else 0
    for (i in 0 until data.u16(font + 4)) {
        val record = font + 12 + i * 16
        tables[data.getInt(record)] = data.getInt(record + 8)
    }
    tables[CMAP]?.let { cmap ->
        val ranges = CodePointRanges()
        if (!readCmap(data, cmap, ranges)) return null
        val os2 = tables[OS2]
        BakeFontFile(
            weight = if (os2 == null) 400 else data.u16(os2 + 4).coerceIn(1, 1000),
            italic = os2 != null && data.u16(os2 + 62) and 1 != 0,
            starts = ranges.starts.toIntArray(),
            ends = ranges.ends.toIntArray(),
        ).takeIf { ranges.starts.isNotEmpty() }
    }
} catch (_: IndexOutOfBoundsException) {
    null
}

private const val COLLECTION = 0x74746366
private const val CMAP = 0x636d6170
private const val OS2 = 0x4f532f32

private fun ByteBuffer.u16(at: Int): Int = getShort(at).toInt() and 0xffff

/** Ascending code points, joined into ranges. */
private class CodePointRanges {
    val starts = ArrayList<Int>()
    val ends = ArrayList<Int>()

    fun add(start: Int, end: Int) {
        if (ends.isNotEmpty() && ends.last() + 1 == start) ends[ends.size - 1] = end else {
            starts.add(start)
            ends.add(end)
        }
    }
}

/** False when the table is not in order. */
private fun readCmap(data: ByteBuffer, cmap: Int, out: CodePointRanges): Boolean {
    var full = -1
    var basic = -1
    for (i in 0 until data.u16(cmap + 2)) {
        val record = cmap + 4 + i * 8
        val platform = data.u16(record)
        val encoding = data.u16(record + 2)
        if (platform != 0 && !(platform == 3 && (encoding == 1 || encoding == 10))) continue
        val table = cmap + data.getInt(record + 4)
        when (data.u16(table)) {
            12 -> full = table
            4 -> basic = table
        }
    }
    return if (full >= 0) readAllPlanes(data, full, out) else basic >= 0 && readBasicPlane(data, basic, out)
}

/** Format 12: groups of characters with consecutive glyphs. Glyph 0 means "not in this font". */
private fun readAllPlanes(data: ByteBuffer, table: Int, out: CodePointRanges): Boolean {
    var last = -1
    for (i in 0 until data.getInt(table + 12)) {
        val group = table + 16 + i * 12
        val start = data.getInt(group)
        val end = data.getInt(group + 4)
        if (start <= last || end < start || end > Character.MAX_CODE_POINT) return false
        last = end
        val first = if (data.getInt(group + 8) == 0) start + 1 else start
        if (first <= end) out.add(first, end)
    }
    return true
}

/** Format 4: segments, each with an offset to the glyph or a list of glyphs. */
private fun readBasicPlane(data: ByteBuffer, table: Int, out: CodePointRanges): Boolean {
    val size = data.u16(table + 6)
    val endCodes = table + 14
    val startCodes = endCodes + size + 2
    val deltas = startCodes + size
    val offsets = deltas + size
    var last = -1
    for (i in 0 until size step 2) {
        val offset = data.u16(offsets + i)
        val start = data.u16(startCodes + i)
        val end = data.u16(endCodes + i)
        if (start <= last || end < start) return false
        last = end
        for (code in start..end) {
            if (code == 0xffff) continue
            val glyph = if (offset == 0) {
                (code + data.u16(deltas + i)) and 0xffff
            } else {
                data.u16(offsets + i + offset + (code - start) * 2)
            }
            if (glyph != 0) out.add(code, code)
        }
    }
    return true
}
