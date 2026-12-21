package com.bakenative

import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.FloatQuad
import com.bakenative.batch.ColorQuad
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import org.robolectric.RuntimeEnvironment
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * `background-clip: padding-box` on every view kind that draws a background, in pixels: the
 * repro `<span style="border:4px solid transparent;background:red;background-clip:padding-box">x</span>`
 * (a text view) and one view per kind. The transparent border shows white; the padding box red.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackgroundClipKindsTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val red = 0xFFFF0000.toInt()

    @Test
    fun scrollingRowsCannotPaintOverTheListBorder() {
        val list = BakeScroll(context)
        list.applyFrame(0, 0, 40, 40)
        list.applyVisual(Color.WHITE, 0f, 0f, 0f, 0f, 3f, Color.BLACK, 1f, true, 0f, 0, 0)
        val row = View(context)
        row.setBackgroundColor(red)
        list.addView(row)
        row.layout(3, 3, 37, 100)
        val parent = android.widget.FrameLayout(context)
        parent.addView(list)
        parent.layout(0, 0, 40, 40)
        list.applyFrame(0, 0, 40, 40)
        for (offset in listOf(0, 20)) {
            list.scrollTo(0, offset)
            val bmp = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
            parent.draw(Canvas(bmp))
            assertEquals(Color.BLACK, bmp.getPixel(20, 1))
            assertEquals(red, bmp.getPixel(20, 3))
            assertEquals(red, bmp.getPixel(20, 36))
            assertEquals(Color.BLACK, bmp.getPixel(20, 38))
        }
    }

    private fun render(view: View, scrollY: Int = 0): Bitmap {
        val framed = view as BakeFramedView
        framed.applyFrame(0, 0, 40, 40)
        // Transparent 4px border on every side (style solid, sides 0xF0) with the padding-box bit.
        framed.applyVisual(red, 0f, 0f, 0f, 0f, 4f, 0x00000000, 1f, false, 0f, 0, 0x1F0)
        view.measure(View.MeasureSpec.makeMeasureSpec(40, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(40, View.MeasureSpec.EXACTLY))
        view.layout(0, 0, 40, 40)
        val bmp = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.WHITE)
        if (scrollY == 0) {
            view.draw(canvas)
            return bmp
        }
        // Scrolled: drawn by its parent, which applies the scroll offset to the content.
        val content = View(context)
        (view as android.view.ViewGroup).addView(content)
        content.layout(0, 0, 40, 400)
        view.scrollTo(0, scrollY)
        val parent = android.widget.FrameLayout(context)
        parent.addView(view)
        parent.measure(View.MeasureSpec.makeMeasureSpec(40, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(40, View.MeasureSpec.EXACTLY))
        parent.layout(0, 0, 40, 40)
        view.layout(0, 0, 40, 40)
        content.layout(0, 0, 40, 400)
        parent.draw(canvas)
        return bmp
    }

    private fun assertPaddingBox(name: String, view: View, scrollY: Int = 0) {
        val bmp = render(view, scrollY)
        for ((x, y) in listOf(20 to 1, 38 to 20, 20 to 38, 1 to 38, 38 to 38)) {
            val p = bmp.getPixel(x, y)
            assertTrue("$name: border pixel ($x,$y) is ${Integer.toHexString(p)}", Color.green(p) > 240 && Color.blue(p) > 240)
        }
        for ((x, y) in listOf(30 to 30, 34 to 6, 6 to 34)) {
            val p = bmp.getPixel(x, y)
            assertTrue("$name: padding pixel ($x,$y) is ${Integer.toHexString(p)}", Color.red(p) > 240 && Color.green(p) < 15)
        }
    }

    @Test fun box() = assertPaddingBox("box", BakeView(context))
    @Test fun text() = assertPaddingBox("text", BakeText(context))
    @Test fun input() = assertPaddingBox("input", BakeTextInput(context))
    @Test fun textarea() = assertPaddingBox("textarea", BakeTextInput(context, multiline = true))
    @Test fun image() = assertPaddingBox("image", BakeImageView(context))
    @Test fun svg() = assertPaddingBox("svg", BakeSvgView(context))
    @Test fun chart() = assertPaddingBox("chart", BakeChart(context))
    @Test fun list() = assertPaddingBox("list", BakeRecyclerList(context))
    @Test fun scroll() = assertPaddingBox("scroll", BakeScroll(context))
    @Test fun scrolled() = assertPaddingBox("scroll (scrolled)", BakeScroll(context), scrollY = 100)

    @Test fun reusedBoxSwitchesBetweenSolidGradientRoundedClipAndBorder() {
        val view = BakeView(context)
        view.applyFrame(0, 0, 40, 40)
        val bitmap = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
        fun draw() {
            bitmap.eraseColor(Color.WHITE)
            view.draw(Canvas(bitmap))
        }
        view.applyVisual(red, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        draw()
        assertEquals(red, bitmap.getPixel(0, 0))
        view.applyGradient(90f, 2, Color.BLUE, Color.BLUE, 0, 0, 0f, 1f, 0f, 0f)
        view.applyVisual(red, 16f, 0f, 0f, 0f, 4f, Color.GREEN, 1f, true, 0f)
        view.box.applyResolved(DecodedPaint(
            radiusY = FloatQuad(16f), stroke = FloatQuad(14f),
            contour = floatArrayOf(12f, 12f, 0f, 0f, 0f, 0f, 0f, 0f),
            borderColors = ColorQuad(Color.GREEN, Color.GREEN, Color.GREEN, Color.GREEN),
        ), 1f)
        val child = BakeView(context)
        view.addView(child)
        child.applyFrame(0, 0, 10, 10)
        child.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        draw()
        assertEquals(Color.WHITE, bitmap.getPixel(0, 0))
        // The 12px inner arc is centered at (16,16). Pixel (7,7) straddles it.
        assertEquals(Color.GREEN, bitmap.getPixel(6, 6))
        assertTrue(Color.green(bitmap.getPixel(7, 7)) in 1..254)
        assertEquals(Color.BLACK, bitmap.getPixel(8, 8))
        assertEquals(Color.BLUE, bitmap.getPixel(20, 20))
        assertEquals(Color.GREEN, bitmap.getPixel(38, 20))
        view.applyGradient(90f, 0, 0, 0, 0, 0, 0f, 0f, 0f, 0f)
        view.applyVisual(Color.YELLOW, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        draw()
        assertEquals(Color.BLACK, bitmap.getPixel(0, 0))
        assertEquals(Color.YELLOW, bitmap.getPixel(38, 20))
    }

    @Test fun backgroundImageCanBeAddedClearedAndReappliedOverASolidFill() {
        val image = Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888)
        image.eraseColor(Color.BLUE)
        val url = "asset://tile.png"
        val key = "box-test||$url"
        BakeImageLoader.bitmapCache.put(key, image)
        try {
            for (view in listOf(BakeView(context), BakeText(context))) {
                val framed = view as BakeFramedView
                framed.applyFrame(0, 0, 40, 40)
                framed.applyVisual(red, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
                val bitmap = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
                for (src in listOf("", url, "", url)) {
                    when (view) {
                        is BakeView -> view.applyBackgroundImage(src, 1, 0, bundleAssetPrefix = "box-test", bundleDir = null)
                        is BakeText -> view.applyBackgroundImage(src, 1, 0, bundleAssetPrefix = "box-test", bundleDir = null)
                    }
                    bitmap.eraseColor(Color.WHITE)
                    view.draw(Canvas(bitmap))
                    assertEquals(if (src.isEmpty()) red else Color.BLUE, bitmap.getPixel(20, 20))
                }
            }
        } finally {
            BakeImageLoader.bitmapCache.remove(key)
        }
    }
    @Test fun select() {
        val select = BakeControlView(context)
        select.applyControl(BakeControlView.KIND_SELECT, "", false, false, 0.0)
        assertPaddingBox("select", select)
    }

    /**
     * `border-width: 2px 8px; border-radius: 10px`: Chromium's padding box has elliptical corners
     * (horizontal radius 10 - 8, vertical 10 - 2). Red coverage (0-255) at the top-left corner from
     * Chromium (tests/e2e/parity5/inner-corner-probe.ts); the wider border on both axes gives about
     * 255 at (8, 4) and is rejected.
     */
    @Test fun unequalBordersShapeEachAxisOfTheInnerCorner() {
        val view = BakeView(context)
        view.applyFrame(0, 0, 60, 40)
        view.applyVisual(red, 10f, 10f, 10f, 10f, 8f, 0x00000000, 1f, false, 0f, 0, 0x1F0)
        view.applyBorderWidths(2f, 8f, 2f, 8f)
        view.box.applyResolved(DecodedPaint(
            radiusY = FloatQuad(10f, 10f, 10f, 10f),
            contour = floatArrayOf(2f, 8f, 2f, 8f, 2f, 8f, 2f, 8f), unequal = true,
        ), 1f)
        view.measure(View.MeasureSpec.makeMeasureSpec(60, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(40, View.MeasureSpec.EXACTLY))
        view.layout(0, 0, 60, 40)
        val bmp = Bitmap.createBitmap(60, 40, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.WHITE)
        view.draw(canvas)
        val chromium = listOf((8 to 3) to 33, (8 to 4) to 128, (8 to 6) to 208, (8 to 10) to 255, (9 to 2) to 156, (7 to 10) to 0, (10 to 1) to 0)
        for ((xy, want) in chromium) {
            val got = 255 - Color.green(bmp.getPixel(xy.first, xy.second))
            assertTrue("coverage at $xy is $got, Chromium $want", kotlin.math.abs(got - want) <= 40)
        }
    }

    /** A visible unequal solid border is a ring of the side widths on every kind, not the widest all around. */
    @Test fun unequalSolidBorderIsARingOfTheSideWidths() {
        val blue = 0xFF0000FF.toInt()
        for ((name, view) in listOf("box" to BakeView(context), "input" to BakeTextInput(context), "svg" to BakeSvgView(context))) {
            (view as BakeFramedView).applyFrame(0, 0, 60, 40)
            view.applyVisual(red, 0f, 0f, 0f, 0f, 8f, blue, 1f, false, 0f, 0, 0x1F0)
            when (view) {
                is BakeView -> view.applyBorderWidths(2f, 8f, 2f, 8f)
                is BakeTextInput -> view.applyBorderWidths(2f, 8f, 2f, 8f)
                is BakeSvgView -> view.applyBorderWidths(2f, 8f, 2f, 8f)
            }
            val box = if (view is BakeView) view.box else (view.background as BakeBoxDrawable).box
            box.applyResolved(DecodedPaint(unequal = true, borderColors = ColorQuad(blue, blue, blue, blue)), 1f)
            view.measure(View.MeasureSpec.makeMeasureSpec(60, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(40, View.MeasureSpec.EXACTLY))
            view.layout(0, 0, 60, 40)
            val bmp = Bitmap.createBitmap(60, 40, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            canvas.drawColor(Color.WHITE)
            view.draw(canvas)
            for ((x, y) in listOf(3 to 20, 6 to 20, 56 to 20, 30 to 0, 30 to 39)) {
                val p = bmp.getPixel(x, y)
                assertTrue("$name: border pixel ($x,$y) is ${Integer.toHexString(p)}", Color.blue(p) > 240 && Color.red(p) < 15)
            }
            for ((x, y) in listOf(30 to 3, 30 to 36, 9 to 20, 50 to 20)) {
                val p = bmp.getPixel(x, y)
                assertTrue("$name: padding pixel ($x,$y) is ${Integer.toHexString(p)}", Color.red(p) > 240 && Color.blue(p) < 15)
            }
        }
    }
}
