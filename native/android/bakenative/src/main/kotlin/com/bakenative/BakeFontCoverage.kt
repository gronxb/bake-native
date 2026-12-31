package com.bakenative

import android.content.res.AssetManager
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Says which characters a font draws itself. */
internal fun interface BakeGlyphs {
    fun has(codePoint: Int): Boolean
}

/**
 * The characters of one font file, read from its `cmap` table. `Paint.hasGlyph` cannot answer this: it is also true
 * when one of the system's fallback fonts has the character.
 *
 * [ranges] holds the first and the last character of each range, in order.
 */
internal class BakeFontCoverage private constructor(private val ranges: IntArray) : BakeGlyphs {
    override fun has(codePoint: Int): Boolean {
        var low = 0
        var high = ranges.size / 2 - 1
        while (low <= high) {
            val middle = (low + high) ushr 1
            when {
                codePoint < ranges[middle * 2] -> high = middle - 1
                codePoint > ranges[middle * 2 + 1] -> low = middle + 1
                else -> return true
            }
        }
        return false
    }

    private class Ranges {
        private var values = IntArray(64)
        private var size = 0
        var inOrder = true
            private set

        fun add(first: Int, last: Int) {
            if (first > last) return
            if (size > 0 && first <= values[size - 1]) inOrder = false
            if (size > 0 && first == values[size - 1] + 1) {
                values[size - 1] = last
                return
            }
            if (size == values.size) values = values.copyOf(size * 2)
            values[size++] = first
            values[size++] = last
        }

        fun toArray(): IntArray = values.copyOf(size)
    }

    companion object {
        private const val CMAP = 0x636d6170
        private const val COLLECTION = 0x74746366

        /** Null when the font has no table for Unicode that this can read. Throws when the bytes are not a font. */
        fun read(bytes: ByteBuffer): BakeFontCoverage? {
            val font = bytes.duplicate().order(ByteOrder.BIG_ENDIAN)
            val start = if (font.getInt(0) == COLLECTION) font.getInt(12) else 0
            val record = (0 until font.unsigned(start + 4)).map { start + 12 + 16 * it }
                .firstOrNull { font.getInt(it) == CMAP } ?: return null
            val cmap = font.getInt(record + 8)
            // A table with all of Unicode (format 12) before one that ends at U+FFFF (format 4).
            val tables = (0 until font.unsigned(cmap + 2)).map { cmap + 4 + 8 * it }
                .filter { isUnicode(font.unsigned(it), font.unsigned(it + 2)) }
                .map { cmap + font.getInt(it + 4) }
            val ranges = Ranges()
            val full = tables.firstOrNull { font.unsigned(it) == 12 }
            val basic = tables.firstOrNull { font.unsigned(it) == 4 }
            when {
                full != null -> readFormat12(font, full, ranges)
                basic != null -> readFormat4(font, basic, ranges)
                else -> return null
            }
            return if (ranges.inOrder) BakeFontCoverage(ranges.toArray()) else null
        }

        private fun isUnicode(platform: Int, encoding: Int) =
            platform == 0 && encoding != 5 || platform == 3 && (encoding == 1 || encoding == 10)

        private fun ByteBuffer.unsigned(at: Int): Int = getShort(at).toInt() and 0xffff

        private fun readFormat12(font: ByteBuffer, table: Int, ranges: Ranges) {
            for (group in 0 until font.getInt(table + 12)) {
                val at = table + 16 + 12 * group
                // Glyph 0 is the box for a character the font does not have.
                val first = if (font.getInt(at + 8) == 0) font.getInt(at) + 1 else font.getInt(at)
                ranges.add(first, font.getInt(at + 4))
            }
        }

        private fun readFormat4(font: ByteBuffer, table: Int, ranges: Ranges) {
            val twice = font.unsigned(table + 6)
            val ends = table + 14
            val starts = ends + twice + 2
            val deltas = starts + twice
            val offsets = deltas + twice
            for (segment in 0 until twice step 2) {
                val first = font.unsigned(starts + segment)
                val last = minOf(font.unsigned(ends + segment), 0xfffe)
                val delta = font.unsigned(deltas + segment)
                val offset = font.unsigned(offsets + segment)
                if (offset == 0) {
                    val missing = -delta and 0xffff
                    if (missing in first..last) {
                        ranges.add(first, missing - 1)
                        ranges.add(missing + 1, last)
                    } else {
                        ranges.add(first, last)
                    }
                    continue
                }
                for (character in first..last) {
                    val glyph = font.unsigned(offsets + segment + offset + 2 * (character - first))
                    if (glyph != 0 && (glyph + delta) and 0xffff != 0) ranges.add(character, character)
                }
            }
        }
    }
}

/** The characters of each font file, for as long as the file stays the same. */
internal object BakeFontCoverages {
    /** For a font that cannot be read here: Android decides, as it did before the list was followed. */
    private val every = BakeGlyphs { true }
    private val known = BakeFontFileCache<BakeGlyphs>()

    @Synchronized
    fun of(file: File): BakeGlyphs {
        known.check(file)
        return shared(file.absolutePath) { BakeFontBytes.of(file) }
    }

    @Synchronized
    fun of(assets: AssetManager, packagePath: String, path: String): BakeGlyphs =
        shared(BakeFontBytes.assetSource(packagePath, path)) { BakeFontBytes.of(assets, packagePath, path) }

    @Synchronized
    fun dropMissingFiles() = known.checkAll(emptyList())

    private inline fun shared(source: String, bytes: () -> ByteBuffer): BakeGlyphs =
        known[source, ""] ?: (runCatching { BakeFontCoverage.read(bytes()) }.getOrNull() ?: every)
            .also { known[source, ""] = it }
}
