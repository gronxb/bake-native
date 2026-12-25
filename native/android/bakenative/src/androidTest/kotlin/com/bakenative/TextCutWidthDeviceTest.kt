package com.bakenative

import android.graphics.Color
import android.graphics.Typeface
import android.text.TextPaint
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * The rows of `TextCutWidthTest` (#514) with the text library of the device. Android 9 has one of its own, and
 * a width that is a whole step must not become one step more there.
 */
class TextCutWidthDeviceTest {
    @get:Rule val device = TextOnDevice()

    /** [units]: the box in steps of 1/64 device px. */
    private class Row(val dpi: Int, val sizePx: Float, val kept: String, val units: Int)

    private val text = "The menu is in the middle"
    private val rows = listOf(
        Row(160, 12f, "The menu is in", 5465),
        Row(160, 12f, "The menu is in the", 6814),
        Row(160, 16f, "The menu is in the", 9085),
        Row(320, 24f, "The menu is in", 10930),
        Row(320, 24f, "The menu is in the", 13627),
        Row(320, 32f, "The menu is in the", 18169),
        Row(420, 31.5f, "The menu is in", 14345),
        Row(420, 31.5f, "The menu is in the", 17885),
        Row(420, 42f, "The menu is in", 19126),
        Row(420, 42f, "The menu is in the", 23846),
        Row(480, 36f, "The menu is in", 16394),
        Row(480, 36f, "The menu is in the", 20440),
        Row(480, 48f, "The menu is in", 21859),
        Row(480, 48f, "The menu is in the", 27253),
    )

    @Before
    fun geist() {
        val file = device.font("Geist-Variable.ttf")
        BakeTypefaceCache.registerFont(file.name, file)
        BakeTypefaceCache.setDefaultFamily(file.name)
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** What each line shows in a box that is [narrower] steps narrower than Chromium's. */
    private fun shown(row: Row, narrower: Int): String {
        device.screen(row.dpi)
        val view = BakeText(device.context)
        assertEquals("SETUP: the density", row.dpi / 160f, view.density, 0f)
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = row.sizePx, weight = 400, maxLines = 1, textAlign = 0,
            textOverflow = 1,
        )
        val layout = view.ensureLayout((row.units - narrower) / 64f)
        val lines = (0 until layout.lineCount).joinToString("|") {
            layout.text.substring(layout.getLineStart(it), layout.getLineEnd(it))
        }
        device.say("${row.sizePx} px, ${row.units - narrower} steps: \"$lines\"")
        return lines
    }

    /** One line for each row that differs. */
    private fun wrong(narrower: Int, expected: (Row) -> String) = rows.mapNotNull { row ->
        val lines = shown(row, narrower)
        if (lines == expected(row)) null
        else "${row.sizePx} px, ${row.units - narrower} steps: \"$lines\", Chromium \"${expected(row)}\""
    }.joinToString("\n")

    @Test
    fun lettersThatFillTheBoxWithTheSignStay() = assertEquals("", wrong(narrower = 0) { "${it.kept}…" })

    @Test
    fun oneStepLessDropsOneLetter() = assertEquals("", wrong(narrower = 1) { "${it.kept.dropLast(1)}…" })

    /** No check: which "…" of its two Android takes from the font of the parity pages. Chromium's is 1059.1 px wide. */
    @Test
    fun theSignOfTheParityFontIsLogged() {
        val paint = TextPaint().apply {
            placeLettersExactly()
            typeface = Typeface.createFromFile(device.font("BakeParitySans-Regular.ttf"))
            textSize = 1000f
        }
        device.say("\"…\" of BakeParitySans at 1000 px: ${paint.getRunAdvance("…", 0, 1, 0, 1, false, 1)}")
    }
}
