package com.bakenative

import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val CORPUS = "native/rust/crates/bake-text/corpus/fonts"

/** Which characters a font file has, read from the file. */
class BakeFontCoverageTest {
    private fun ints16(vararg values: Int): ByteArray =
        ByteBuffer.allocate(values.size * 2).apply { values.forEach { putShort(it.toShort()) } }.array()

    /** A font with nothing but `cmap` tables: platform, encoding and content of each. */
    private fun font(vararg tables: Triple<Int, Int, ByteArray>): ByteBuffer {
        val head = 4 + 8 * tables.size
        val out = ByteBuffer.allocate(28 + head + tables.sumOf { it.third.size })
        out.putInt(0x00010000).putShort(1).putShort(0).putShort(0).putShort(0)
        out.putInt(0x636d6170).putInt(0).putInt(28).putInt(0)
        out.putShort(0).putShort(tables.size.toShort())
        var at = head
        for ((platform, encoding, bytes) in tables) {
            out.putShort(platform.toShort()).putShort(encoding.toShort()).putInt(at)
            at += bytes.size
        }
        tables.forEach { out.put(it.third) }
        out.rewind()
        return out
    }

    /** Segments of first, last, delta, and the glyphs when the segment has a list of them. */
    private class Segment(val first: Int, val last: Int, val delta: Int, val glyphs: List<Int>? = null)

    private fun format4(vararg segments: Segment): ByteArray {
        val all = segments.toList() + Segment(0xffff, 0xffff, 1)
        val n = all.size
        var listed = 0
        val offsets = all.mapIndexed { i, s -> if (s.glyphs == null) 0 else (2 * (n - i) + 2 * listed).also { listed += s.glyphs.size } }
        val words = listOf(4, 0, 0, n * 2, 0, 0, 0) + all.map { it.last } + 0 + all.map { it.first } + all.map { it.delta } +
            offsets + all.flatMap { it.glyphs.orEmpty() }
        return ints16(*words.toIntArray())
    }

    private fun format12(vararg groups: List<Int>): ByteArray =
        ByteBuffer.allocate(16 + 12 * groups.size).apply {
            putShort(12).putShort(0).putInt(0).putInt(0).putInt(groups.size)
            groups.forEach { group -> group.forEach { putInt(it) } }
        }.array()

    private fun BakeFontCoverage?.of(range: IntRange) = range.filter { this!!.has(it) }

    @Test
    fun aSegmentWithADeltaLeavesOutTheCharacterOfGlyphZero() {
        val font = BakeFontCoverage.read(font(Triple(3, 1, format4(Segment(0x40, 0x44, 0x10000 - 0x42), Segment(0x50, 0x51, 1)))))
        assertEquals(listOf(0x40, 0x41, 0x43, 0x44, 0x50, 0x51), font.of(0x30..0x60))
        assertEquals(emptyList<Int>(), font.of(0xfff0..0x1000f))
    }

    @Test
    fun aSegmentWithAListOfGlyphsLeavesOutTheMissingOnes() {
        val font = BakeFontCoverage.read(
            font(Triple(0, 3, format4(Segment(0x41, 0x43, 0, listOf(5, 0, 6)), Segment(0x61, 0x62, 0, listOf(0, 7))))),
        )
        assertEquals(listOf(0x41, 0x43, 0x62), font.of(0x30..0x70))
    }

    @Test
    fun theTableWithAllOfUnicodeIsUsed() {
        val small = Triple(3, 1, format4(Segment(0x41, 0x42, 1)))
        val full = Triple(3, 10, format12(listOf(0x41, 0x42, 1), listOf(0x1f600, 0x1f602, 0)))
        assertEquals(listOf(0x41, 0x42, 0x1f601, 0x1f602), BakeFontCoverage.read(font(small, full)).of(0..0x1ffff))
    }

    @Test
    fun aFontWithoutAUnicodeTableSaysNothing() {
        assertNull(BakeFontCoverage.read(font(Triple(1, 0, format4(Segment(0x41, 0x42, 1))))))
    }

    /** The files of the repository that the tests of the font list use. */
    @Test
    fun realFonts() {
        val latin = BakeFontCoverage.read(ByteBuffer.wrap(repositoryFile("$CORPUS/face/BakeFace-Regular.ttf").readBytes()))!!
        val korean = BakeFontCoverage.read(ByteBuffer.wrap(repositoryFile("$CORPUS/BakeCorpusSans-Regular.ttf").readBytes()))!!
        assertEquals(listOf(true, true, true, false), "HI 국".map { latin.has(it.code) })
        assertEquals(listOf(true, true), "국규".map { korean.has(it.code) })
    }
}
