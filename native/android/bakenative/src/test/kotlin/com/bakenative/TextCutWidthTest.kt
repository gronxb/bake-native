package com.bakenative

import android.graphics.Color
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The letters that stay before the "…" of a cut text, when they and the sign fill the box exactly (#514).
 *
 * Each box is the narrowest one in which Chromium 159.0.8154.6 keeps the letters, for this text in Geist with
 * `white-space: nowrap; text-overflow: ellipsis`, at 1, 2, 2.625 and 3 device px per px. In a box 1/64 device px
 * narrower it drops one letter more. Its box is the width of the letters and the width of the sign, each rounded up to
 * 1/64 device px. No pair of letters at these cuts is kerned.
 *
 * Not here: 14 letters at 16 and 32 px. Their width is less than 0.15 steps above a whole step, which is as much as
 * Android's own rounding of 14 letters can take away.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextCutWidthTest {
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
        val file = repositoryFile("packages/core/fonts/Geist-Variable.ttf")
        BakeTypefaceCache.registerFont(file.name, file)
        BakeTypefaceCache.setDefaultFamily(file.name)
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** What each line shows in a box that is [narrower] steps narrower than Chromium's. */
    private fun shown(row: Row, narrower: Int, overflow: Int): String {
        RuntimeEnvironment.setQualifiers("+${row.dpi}dpi")
        val view = BakeText(RuntimeEnvironment.getApplication())
        assertEquals("SETUP: the density", row.dpi / 160f, view.density, 0f)
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = row.sizePx, weight = 400, maxLines = 1, textAlign = 0,
            textOverflow = overflow,
        )
        val layout = view.ensureLayout((row.units - narrower) / 64f)
        return (0 until layout.lineCount).joinToString("|") {
            layout.text.substring(layout.getLineStart(it), layout.getLineEnd(it))
        }
    }

    /** One line for each row that differs. */
    private fun wrong(narrower: Int, overflow: Int = 1, expected: (Row) -> String) = rows.mapNotNull { row ->
        val lines = shown(row, narrower, overflow)
        if (lines == expected(row)) null
        else "${row.sizePx} px, ${row.units - narrower} steps: \"$lines\", Chromium \"${expected(row)}\""
    }.joinToString("\n")

    @Test
    fun lettersThatFillTheBoxWithTheSignStay() = assertEquals("", wrong(narrower = 0) { "${it.kept}…" })

    @Test
    fun oneStepLessDropsOneLetter() = assertEquals("", wrong(narrower = 1) { "${it.kept.dropLast(1)}…" })

    /** The same boxes for `white-space: nowrap`. Two steps are 2/64 device px: iOS drops the letter too, the desktop keeps it. */
    @Test
    fun aTextOnOneLineHasTheSameLimit() {
        for (narrower in 0..2) {
            val dropped = if (narrower == 0) 0 else 1
            assertEquals("$narrower steps", "", wrong(narrower, overflow = 5) { "${it.kept.dropLast(dropped)}…" })
        }
    }
}
