package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import com.bakenative.batch.ColorQuad
import com.bakenative.batch.DecodedGradient
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.FloatQuad
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * `background-clip` on the shared box painter, in pixels: with padding-box the background is
 * painted inside the border (a translucent border shows only itself over what is behind the
 * box); with border-box (the initial value) the background shows through the border.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackgroundClipTest {
    private val blue = 0x800000FF.toInt()
    private val red = 0x80FF0000.toInt()

    // The 40px dot in #351. The core clamps the 9999px corners to 20px and
    // supplies the stroke centerline separately from the padding contour.
    private fun dot(
        density: Float = 1f, width: Float = 8f, top: Float = width,
        border: Int = Color.WHITE, style: Int = 0, gradient: Boolean = false,
        behind: Int = Color.WHITE, backgroundOnly: Boolean = false,
        box: BakeBoxVisual = BakeBoxVisual(),
    ): Bitmap {
        val size = 40f * density
        val bitmap = Bitmap.createBitmap(size.toInt(), size.toInt(), Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(behind)
        val canvas = Canvas(bitmap)
        val r = 20f * density
        val strokeRadius = 20f - width / 2f
        val stops = if (gradient) 2 else 0
        box.applyVisual(0xFF202020.toInt(), r, r, r, r, width * density, border, 0xF0 or style, false)
        box.applyBorderWidths(top * density, width * density, width * density, width * density)
        box.applyGradient(90f, stops, Color.RED, Color.BLUE, 0, 0, 0f, 1f, 0f, 0f)
        box.applyResolved(
            DecodedPaint(
                radiusY = FloatQuad(20f, 20f, 20f, 20f),
                stroke = FloatQuad(strokeRadius, strokeRadius, strokeRadius, strokeRadius),
                borderColors = ColorQuad(border, border, border, border),
                contour = FloatArray(8) { 20f - (if (it == 1 || it == 3) top else width) },
                unequal = top != width,
                dash = if (style == 1) width * 3 else 0f,
                gap = if (style == 1) width * 2 else 0f,
                gradient = DecodedGradient(stopCount = stops),
                endpoints = FloatQuad(0f, 20f, 40f, 20f),
            ),
            density,
        )
        box.drawBackground(canvas, size, size)
        if (!backgroundOnly) box.drawBorder(canvas, size, size)
        return bitmap
    }

    private fun assertWhiteEdge(bitmap: Bitmap) {
        val r = bitmap.width / 2f
        for (y in 0 until bitmap.height) for (x in 0 until bitmap.width) {
            val dx = x + 0.5f - r
            val dy = y + 0.5f - r
            if (dx * dx + dy * dy >= (r - 1f) * (r - 1f)) {
                assertEquals("dark fringe at ($x, $y)", Color.WHITE, bitmap.getPixel(x, y))
            }
        }
    }

    @Test fun opaqueRoundBorderKeepsDarkFillOffItsOuterEdge() {
        val bitmap = dot()
        assertEquals(0xFF202020.toInt(), bitmap.getPixel(20, 20))
        val contrast = dot(behind = Color.GREEN)
        assertEquals(Color.GREEN, contrast.getPixel(0, 0))
        assertEquals(Color.WHITE, contrast.getPixel(2, 20))
        assertWhiteEdge(bitmap)
    }

    @Test fun fractionalDensityLeavesNoSeamBetweenTheFillAndStroke() {
        val bitmap = dot(density = 2.625f, border = Color.BLUE, behind = Color.GREEN)
        assertEquals(105, bitmap.width)
        // Both the blue border and the dark fill have red == green. Any extra
        // green around the inner circle comes from a gap exposing the canvas.
        for (y in 0 until 105) for (x in 0 until 105) {
            val dx = x - 52
            val dy = y - 52
            if (dx * dx + dy * dy <= 49 * 49) {
                val p = bitmap.getPixel(x, y)
                assertEquals("gap at ($x, $y)", Color.red(p), Color.green(p))
            }
        }
        assertWhiteEdge(dot(density = 2.625f))
    }

    @Test fun oneDevicePixelStrokeInsetsTheFillByHalfAPixel() {
        // The core snaps every positive CSS border to at least one device pixel.
        // Blink 159.0.8154.6 applies the half-width inset without a width cutoff.
        val density = 2.625f
        val fill = dot(density = density, width = 1f / density, backgroundOnly = true)
        // 40 CSS px span 105 device px. Compare the fill before the stroke covers it.
        val reference = Bitmap.createBitmap(105, 105, Bitmap.Config.ARGB_8888)
        reference.eraseColor(Color.WHITE)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF202020.toInt() }
        Canvas(reference).drawRoundRect(RectF(0.5f, 0.5f, 104.5f, 104.5f), 52f, 52f, paint)
        assertTrue("expected a half-pixel inset on all four edges", fill.sameAs(reference))
    }

    @Test fun translucentStrokeRestoresTheFullFillOnAReusedBox() {
        val box = BakeBoxVisual()
        dot(box = box)
        val translucent = dot(border = red, box = box)
        assertTrue(Color.green(translucent.getPixel(1, 20)) in 15..17)
    }

    @Test fun dashedStrokeKeepsFillUnderTheGaps() {
        assertEquals(0xFF202020.toInt(), dot(style = 1, backgroundOnly = true).getPixel(1, 20))
    }

    @Test fun unequalSidesKeepTheFillInsideTheThinnerSide() {
        assertEquals(0xFF202020.toInt(), dot(top = 2f).getPixel(20, 3))
    }

    @Test fun paddingClipStillEndsAtTheInnerEdgeOfAnOpaqueStroke() {
        val fill = dot(style = 0x100, backgroundOnly = true)
        assertEquals(Color.WHITE, fill.getPixel(6, 20))
        assertEquals(0xFF202020.toInt(), fill.getPixel(9, 20))
    }

    @Test fun roundedGradientKeepsItsColorsAtTheSameCoordinates() {
        val reference = dot(gradient = true, border = Color.TRANSPARENT)
        val bordered = dot(gradient = true)
        assertTrue(Color.red(reference.getPixel(10, 20)) > Color.red(reference.getPixel(29, 20)))
        for (x in 10..29) assertEquals(reference.getPixel(x, 20), bordered.getPixel(x, 20))
        assertWhiteEdge(bordered)
    }

    private fun paint(styleBits: Int, radius: Float = 0f, gradient: Boolean = false): Bitmap {
        val bmp = Bitmap.createBitmap(100, 40, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val box = BakeBoxVisual()
        // borderStyle: solid (0), all four sides (0xF0), plus the clip bit.
        box.applyVisual(blue, radius, radius, radius, radius, 4f, red, 0xF0 or styleBits, false)
        if (radius == 10f) box.contour.fill(6f)
        if (gradient) box.applyGradient(90f, 2, 0xFF00FF00.toInt(), 0xFF00FF00.toInt(), 0, 0, 0f, 1f, 0f, 0f)
        box.drawBackground(canvas, 100f, 40f)
        box.drawBorder(canvas, 100f, 40f)
        return bmp
    }

    @Test
    fun paddingBoxKeepsTheBackgroundOutOfTheBorder() {
        val padding = paint(0x100)
        // In the border band: the border alone (no blue under it).
        assertEquals(0, Color.blue(padding.getPixel(2, 20)))
        assertTrue(Color.red(padding.getPixel(2, 20)) > 200)
        // Inside the padding box: the background.
        assertTrue(Color.blue(padding.getPixel(50, 20)) > 200)
        assertEquals(0, Color.red(padding.getPixel(50, 20)))
    }

    @Test
    fun borderBoxShowsTheBackgroundThroughTheBorder() {
        // Calibration: the initial value paints the background under the border.
        val border = paint(0)
        assertTrue(Color.blue(border.getPixel(2, 20)) > 0)
    }

    @Test
    fun paddingBoxClipsAGradientAndRoundsTheInnerCorners() {
        val grad = paint(0x100, gradient = true)
        assertEquals(0, Color.green(grad.getPixel(2, 20)))
        assertTrue(Color.green(grad.getPixel(50, 20)) > 200)
        // Radius 10, border 4: the padding box's corner is 6, so just inside the border at the
        // corner (4, 4) is outside the rounded background.
        val rounded = paint(0x100, radius = 10f)
        assertEquals(0, Color.blue(rounded.getPixel(4, 4)))
        assertTrue(Color.blue(rounded.getPixel(12, 12)) > 200)
        val box = BakeBoxVisual()
        box.applyVisual(blue, 3f, 3f, 3f, 3f, 4f, red, 0x1F0, false)
        assertTrue(box.contour.all { it == 0f })
    }

    @Test
    fun outerRingPaintsOutsideTheBorderBoxWithoutInsettingBackground() {
        val bmp = Bitmap.createBitmap(120, 60, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.translate(10f, 10f)
        val box = BakeBoxVisual()
        // borderStyle bit 9 (0x200) = border_is_ring (Tailwind ring-*, CSS spread-only box-shadow).
        box.applyVisual(0xFF0000FF.toInt(), 8f, 8f, 8f, 8f, 3f, 0xFFFF0000.toInt(), 0x2F0, false)
        box.drawBackground(canvas, 100f, 40f)
        box.drawBorder(canvas, 100f, 40f)

        // Outside the box (x = 8 -> local -2, y = 30 -> local 20): red ring!
        val outerPx = bmp.getPixel(8, 30)
        assertTrue("expected red outer ring outside box, got ${Integer.toHexString(outerPx)}", Color.red(outerPx) > 200)
        assertEquals(0, Color.blue(outerPx))

        // Inside the box at its left edge (x = 11 -> local +1, y = 30 -> local 20): pure blue background, NOT red!
        val innerEdgePx = bmp.getPixel(11, 30)
        assertTrue("expected blue background at inner edge, got ${Integer.toHexString(innerEdgePx)}", Color.blue(innerEdgePx) > 200)
        assertEquals(0, Color.red(innerEdgePx))
    }
}
