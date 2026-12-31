package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.ceil

/**
 * A word in a box of exactly its own width stays on one line, with this host's own measure (#532). `own_width.rs` and
 * `OwnWidthTests.swift` are the same check, and [OwnWidthDeviceTest] has the core and the font of a device.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OwnWidthTest {
    @get:Rule val core = CoreFontAnswers()

    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun width(measured: Long) = Float.fromBits((measured ushr 32).toInt())
    private fun height(measured: Long) = Float.fromBits(measured.toInt())

    /** The box the core makes for a word this wide: `text_measure.rs` and `DeviceGrid` in `device_grid.rs`. */
    private fun box(width: Float, scale: Float): Float {
        val units = scale * 64
        val up = ceil(width * units) / units
        return (Math.rint(up.toDouble() * scale * 64) / 64 * (1.0 / scale)).toFloat()
    }

    /** The words that need more than one line in a box `narrower` layout units (1/64 device px) under their own width. */
    private fun broken(narrower: Int): List<String> = listOf(1f, 1.25f, 1.5f, 2f, 2.625f, 3f).flatMap { scale ->
        val measurer = BakeTextMeasurer(scale)
        (90..200).flatMap { tenths ->
            listOf("Mina", "Kim", "extraordinary").mapNotNull { word ->
                val size = tenths / 10f
                val whole = measurer.measure(word, size, 400, 0, -1f)
                val box = box(width(whole), scale) - narrower / (64 * scale)
                val lines = height(measurer.measure(word, size, 400, 0, box)) / height(whole)
                "$word ${size}px at $scale: word ${width(whole)}, box $box, $lines lines".takeIf { lines != 1f }
            }
        }
    }

    @Test
    fun aWordIsOnOneLineInABoxOfItsOwnWidth() {
        for (family in listOf(null, "Bake Parity Sans")) {
            if (family != null) BakeTypefaceCache.registerFont(family, font)
            BakeTypefaceCache.setDefaultFamily(family)
            assertEquals("in the font $family", emptyList<String>(), broken(0))
            // Calibration: in a box that is really too narrow, by 1 px and more, every word is broken.
            assertTrue("a narrow box in the font $family", broken(64 * 4).size == 6 * 111 * 3)
        }
    }
}
