package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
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
