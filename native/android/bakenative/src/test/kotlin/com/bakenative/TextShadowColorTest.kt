package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val FOLLOWS = "0,50,0,c1"
private const val BLACK_SHADOW = "0,50,0,4278190080"
private const val HALF_BLACK = 0x8000_0000.toInt()

/**
 * A `text-shadow` without a color has the color of its text (#1721). The core sends `c1` for it once, and a new text
 * color comes alone. The shadows are 50 px below the text, outside its box, so that both are read apart.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextShadowColorTest {
    @get:Rule val font: TestRule = parityFont()

    private lateinit var parent: BakeView
    private lateinit var text: BakeText

    @Before
    fun mount() {
        val context = RuntimeEnvironment.getApplication()
        parent = BakeView(context).apply { applyFrame(0, 0, 200, 200) }
        text = BakeText(context).apply { applyFrame(0, 0, 200, 50) }
        parent.addView(text)
    }

    private fun show(argb: Int, shadow: String) {
        recolor(argb)
        text.applyTextExtras(PARITY_FONT, FONT_SYNTHESIS_ALL, shadow)
    }

    private fun recolor(argb: Int) = text.applyText("H", argb, 40f, 400, 1, 0, lineHeightPx = 50f)

    private fun picture(): Bitmap {
        val out = Bitmap.createBitmap(200, 200, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        text.draw(Canvas(out))
        return out
    }

    /** The color of the pixel that a letter in the given columns and rows covers best. */
    private fun Bitmap.ink(columns: IntRange, rows: IntRange): Int =
        rows.flatMap { y -> columns.map { getPixel(it, y) } }.minByOrNull { Color.red(it) + Color.green(it) + Color.blue(it) }!!

    private fun assertInk(want: Int, rows: IntRange, state: String, columns: IntRange = 0..199) {
        val got = picture().ink(columns, rows)
        val near = listOf<(Int) -> Int>(Color::red, Color::green, Color::blue).all { abs(it(got) - it(want)) <= 2 }
        assertTrue("$state: ${Integer.toHexString(got)}, expected ${Integer.toHexString(want)}", near)
    }

    /** Whether `change` makes the parent draw again. Only then are the pixels outside the box of the text new. */
    private fun parentDrawsAgain(change: () -> Unit): Boolean {
        shadowOf(parent).clearWasInvalidated()
        change()
        return shadowOf(parent).wasInvalidated()
    }

    @Test
    fun theShadowTakesEachNewColorOfTheText() {
        show(Color.RED, FOLLOWS)
        assertInk(Color.RED, 50..99, "the first color")
        recolor(Color.BLUE)
        assertInk(Color.BLUE, 0..49, "the text")
        assertInk(Color.BLUE, 50..99, "its shadow")
    }

    @Test
    fun theShadowHasTheAlphaOfTheText() {
        show(HALF_BLACK, FOLLOWS)
        assertInk(Color.rgb(127, 127, 127), 50..99, "a half transparent text")
        show(Color.BLACK, "0,50,0,c0.5")
        assertInk(Color.rgb(127, 127, 127), 50..99, "half of the alpha of an opaque text")
        show(HALF_BLACK, "0,50,0,c0.5")
        assertInk(Color.rgb(191, 191, 191), 50..99, "half of the alpha of a half transparent text")
        show(Color.TRANSPARENT, FOLLOWS)
        assertInk(Color.WHITE, 50..99, "a transparent text")
    }

    @Test
    fun aShadowWithItsOwnColorKeepsItBesideOneWithout() {
        show(Color.RED, "$FOLLOWS;0,100,0,4278255360")
        recolor(Color.BLUE)
        assertInk(Color.BLUE, 50..99, "the shadow without a color")
        assertInk(Color.GREEN, 100..149, "the green shadow")
    }

    @Test
    fun eachPieceOfAParagraphHasAShadowInItsOwnColor() {
        show(Color.BLACK, FOLLOWS)
        fun run(argb: Int) = BakeInlineRun("H", PARITY_FONT, argb, 40f, 400, false, 0, 0f, 50f)
        val pieces = listOf(0, 1).map {
            BakeInlineTextFragment(
                x = it * 100f, w = 60f, h = 50f, runIndex = it, baseline = 40f, ascent = 38f, descent = 10f, utf16End = 1,
            )
        }
        text.applyInlinePaint(emptyList(), pieces)
        text.applyInlineRuns(listOf(run(Color.RED), run(Color.BLUE)))
        assertInk(Color.RED, 50..99, "the first piece", 0..99)
        assertInk(Color.BLUE, 50..99, "the second piece", 100..199)
        assertTrue("the parent draws again", parentDrawsAgain { text.applyInlineRuns(listOf(run(Color.RED), run(Color.GREEN))) })
        assertInk(Color.RED, 50..99, "the first piece later", 0..99)
        assertInk(Color.GREEN, 50..99, "the second piece later", 100..199)
    }

    @Test
    fun onlyAShadowInTheColorOfTheTextMakesTheParentDrawAgain() {
        for ((shadow, want) in listOf(FOLLOWS to true, "$BLACK_SHADOW;$FOLLOWS" to true, BLACK_SHADOW to false, "" to false)) {
            show(Color.RED, shadow)
            assertEquals("a new color with \"$shadow\"", want, parentDrawsAgain { recolor(Color.BLUE) })
            assertFalse("the same color with \"$shadow\"", parentDrawsAgain { recolor(Color.BLUE) })
        }
    }
}
