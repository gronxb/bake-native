package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer

/** Finds a font of the repository from the module's folder. */
internal fun repoFont(path: String): File =
    generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, path) }.first { it.isFile }

class BakeFontFileTest {
    private fun read(path: String): BakeFontFile? = readBakeFontFile(ByteBuffer.wrap(repoFont(path).readBytes()))

    @Test
    fun readsWeightAndStyle() {
        assertEquals(400, read("examples/codex-relay/assets/fonts/Geist-Regular.ttf")!!.weight)
        assertEquals(700, read("examples/codex-relay/assets/fonts/Geist-Bold.ttf")!!.weight)
        assertFalse(read("packages/core/fonts/Geist-Variable.ttf")!!.italic)
        assertTrue(read("packages/core/fonts/Geist-Italic-Variable.ttf")!!.italic)
    }

    @Test
    fun knowsWhichCharactersAFontHas() {
        val sans = read("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")!!
        val hebrew = read("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf")!!
        assertTrue(sans.covers('A'.code))
        assertFalse(sans.covers(0x5e9))
        assertTrue(hebrew.covers(0x5e9))
        assertFalse(hebrew.covers(0x1f600))
        assertFalse(hebrew.covers(0))
    }

    /** The JDK reads the same files on its own. */
    @Test
    fun agreesWithTheJdkForEveryCharacter() {
        for (path in listOf(
            "tests/e2e/parity5/fonts/BakeParityArabic-Regular.ttf",
            "tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf",
            "packages/core/fonts/Geist-Variable.ttf",
        )) {
            val ours = read(path)!!
            // Not on the compile classpath of an Android module, only in the JDK that runs the test.
            val awt = Class.forName("java.awt.Font")
            val jdk = awt.getMethod("createFont", Int::class.java, File::class.java).invoke(null, 0, repoFont(path))
            val canDisplay = awt.getMethod("canDisplay", Int::class.java)
            // The JDK answers for control and format characters without looking into the font.
            val different = (0x20..0x1ffff).filter { cp ->
                Character.getType(cp) !in setOf(Character.CONTROL, Character.FORMAT, Character.SURROGATE).map { it.toInt() } &&
                    ours.covers(cp) != canDisplay.invoke(jdk, cp)
            }
            assertEquals(path, emptyList<Int>(), different.take(10))
        }
    }

    @Test
    fun readsTheFirstFontOfACollection() {
        val font = repoFont("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf").readBytes()
        val header = 16
        val bytes = ByteBuffer.allocate(header + font.size)
        bytes.put("ttcf".toByteArray()).putInt(0x10000).putInt(1).putInt(header).put(font)
        // The tables of a collection count from the start of the file.
        for (i in 0 until bytes.getShort(header + 4)) {
            val offset = header + 12 + i * 16 + 8
            bytes.putInt(offset, bytes.getInt(offset) + header)
        }
        val read = readBakeFontFile(bytes)!!
        assertTrue(read.covers(0x5e9))
        assertFalse(read.covers(0x1f600))
    }

    /** A font with only a `cmap`: format 4 with these segments, or format 12 with these groups. */
    private fun font(format: Int, ranges: List<Pair<Int, Int>>): ByteBuffer {
        val out = ByteBuffer.allocate(64 + ranges.size * 12)
        out.putInt(0x10000).putShort(1).putShort(0).putInt(0)
        out.put("cmap".toByteArray()).putInt(0).putInt(28).putInt(0)
        out.putShort(0).putShort(1).putShort(3).putShort(if (format == 4) 1 else 10).putInt(12)
        out.putShort(format.toShort()).putShort(0)
        if (format == 4) {
            out.putShort(0).putShort((ranges.size * 2).toShort()).putShort(0).putShort(0).putShort(0)
            for ((_, end) in ranges) out.putShort(end.toShort())
            out.putShort(0)
            for ((start, _) in ranges) out.putShort(start.toShort())
            for (i in ranges) out.putShort(1)
            for (i in ranges) out.putShort(0)
        } else {
            out.putInt(0).putInt(0).putInt(ranges.size)
            for ((start, end) in ranges) out.putInt(start).putInt(end).putInt(1)
        }
        return out
    }

    @Test
    fun aTableMustBeInAscendingOrder() {
        for (format in listOf(4, 12)) {
            val sorted = readBakeFontFile(font(format, listOf(0x41 to 0x5a, 0x61 to 0x7a)))!!
            assertTrue(sorted.covers(0x41) && sorted.covers(0x7a))
            assertFalse(sorted.covers(0x5b) || sorted.covers(0x40) || sorted.covers(0x7b))
            for (bad in listOf(
                listOf(0x61 to 0x7a, 0x41 to 0x5a),
                listOf(0x41 to 0x5a, 0x5a to 0x7a),
                listOf(0x5a to 0x41),
            )) assertNull("format $format", readBakeFontFile(font(format, bad)))
        }
        assertNull(readBakeFontFile(font(12, listOf(0x41 to 0x110000))))
        assertNull(readBakeFontFile(font(12, listOf(-5 to 0x41))))
    }

    /** Thousands of segments over the whole plane: without the order check this is 500 million steps. */
    @Test(timeout = 2000)
    fun aDamagedTableDoesNotTakeLong() {
        assertNull(readBakeFontFile(font(4, List(8000) { 0 to 0xfffe })))
    }

    @Test
    fun aDamagedFileIsNoFont() {
        val bytes = repoFont("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf").readBytes()
        assertNull(readBakeFontFile(ByteBuffer.wrap(ByteArray(0))))
        assertNull(readBakeFontFile(ByteBuffer.wrap(bytes.copyOf(200))))
        assertNull(readBakeFontFile(ByteBuffer.wrap("not a font, only some text".toByteArray())))
    }
}
