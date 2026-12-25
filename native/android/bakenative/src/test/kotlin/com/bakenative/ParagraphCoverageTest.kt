package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.TextPaint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val WIDTH = 220
private const val HEIGHT = 60

/**
 * A text covers the same part of each pixel in every color. That holds for a plain text (`TextCoverageTest`), and it
 * has to hold for a paragraph with a text inside too, however it is drawn. Light and dark words are compared with each
 * other and not with a plain text: a plain line may be drawn from larger letters.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ParagraphCoverageTest {
    @get:Rule val core = CoreFontAnswers()

    private fun coverage(draw: (Canvas) -> Unit): List<Int> {
        val image = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        draw(Canvas(image))
        val pixels = IntArray(WIDTH * HEIGHT)
        image.getPixels(pixels, 0, WIDTH, 0, 0, WIDTH, HEIGHT)
        return pixels.map(Color::alpha)
    }

    /** "Menu " with "bar" inside it, in one color. */
    private fun paragraph(color: Int) = BakeText(RuntimeEnvironment.getApplication()).also { view ->
        view.applyFrame(0, 0, WIDTH, HEIGHT)
        view.applyText("Menu bar", color, 16f, 400, 0, 0)
    }

    private fun runs(color: Int) = listOf(
        BakeInlineRun("Menu ", "", color, 16f, 400, false, 0, 0f, 24f),
        BakeInlineRun("bar", "", color, 16f, 700, false, 0, 0f, 24f),
    )

    /** As the core sends it: a piece for each text, at its place. */
    private fun inPieces(color: Int) = paragraph(color).also { view ->
        fun piece(run: Int, end: Int, x: Float) = BakeInlineTextFragment(
            x = x, y = 4f, w = 40f, h = 18f, runIndex = run, baseline = 18f, ascent = 14f, descent = 4f, utf16End = end,
        )
        view.applyInlinePaint(emptyList(), listOf(piece(0, 5, 0f), piece(1, 3, 60f)))
        view.applyInlineRuns(runs(color))
    }

    private fun assertEvenEdges(draw: (Int, Canvas) -> Unit) {
        // Without this, equal edges could come from a canvas that ignores the color.
        val paint = TextPaint(paragraph(Color.BLACK).paint).apply { shader = null }
        val (dark, light) = listOf(Color.BLACK, Color.WHITE).map { color ->
            paint.color = color
            coverage { it.drawText("Menu bar", 0f, 18f, paint) }
        }
        assertTrue("SETUP: without a shader the edges follow the color", dark != light)

        val black = coverage { draw(Color.BLACK, it) }
        val white = coverage { draw(Color.WHITE, it) }
        assertTrue("SETUP: the text has edges", black.count { it in 1..254 } > 20)
        assertEquals("pixels whose coverage follows the color", 0, black.indices.count { black[it] != white[it] })
    }

    @Test
    fun theEdgesOfAParagraphInPiecesDoNotFollowTheColor() = assertEvenEdges { color, canvas ->
        val view = inPieces(color)
        view.drawBakeText(canvas)
        assertEquals("SETUP: drawn in pieces", 2, view.preparedInlineFragments.size)
    }

    @Test
    fun norDoThoseOfAPieceInTwoFonts() = assertEvenEdges { color, canvas ->
        val view = inPieces(color)
        view.ensureInlineTextCache()
        view.preparedInlineFragments = view.preparedInlineFragments.map {
            val end = it.text.length
            PreparedInlineFragment(
                text = it.text, paint = it.paint,
                fontRuns = listOf(BakeFontRun(0, 1, Typeface.SERIF), BakeFontRun(1, end, Typeface.SANS_SERIF)),
                xPx = it.xPx, baselinePx = it.baselinePx, widthPx = it.widthPx, rtl = it.rtl, argb = it.argb,
                hasUnderline = false, underlineTopPx = 0f, underlineBottomPx = 0f,
                hasStrike = false, strikeTopPx = 0f, strikeBottomPx = 0f,
            )
        }
        view.drawBakeText(canvas)
    }

    /** The layout of Android draws a paragraph whose pieces cannot be drawn. */
    @Test
    fun norDoThoseOfAParagraphThatAndroidLaysOut() = assertEvenEdges { color, canvas ->
        val view = paragraph(color)
        view.applyInlineRuns(runs(color))
        view.styledTextPending = true
        view.layoutDirty = true
        view.drawBakeText(canvas)
        assertTrue("SETUP: drawn by the layout", view.styledText != null && view.staticLayout != null)
    }
}
