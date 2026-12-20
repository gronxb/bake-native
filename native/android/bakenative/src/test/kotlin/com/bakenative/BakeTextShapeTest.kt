package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeTextShapeTest {
    @Test
    fun boundedLinesInvalidateOnScaleTrackingAndFontFeatures() {
        val paint = android.text.TextPaint().apply { textSize = 16f }
        val lines = BakeTextLines()
        val first = lines.line("123", paint)
        assertTrue(first != null && lines.line("123", paint) === first)
        paint.textSize *= 2f
        val scaled = lines.line("123", paint)
        assertTrue(scaled !== first)
        paint.letterSpacing = 0.05f
        val tracked = lines.line("123", paint)
        assertTrue(tracked !== scaled)
        paint.fontFeatureSettings = "'tnum'"
        val numeric = lines.line("123", paint)
        assertTrue(numeric !== tracked)
        repeat(128) { lines.line("row $it", paint) }
        assertTrue(lines.line("123", paint) !== numeric)
        assertTrue(lines.line("x".repeat(1025), paint) == null)
    }

    @Test
    fun measureThenDraw() {
        val host = BakeViewHost(
            context = RuntimeEnvironment.getApplication(),
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
        val pixels = Bitmap.createBitmap(320, 80, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(pixels)
        val label = "AV office"
        val lines = host.measurer.lines
        host.measureText(label, 16f, 400, 1, 320f / host.density)
        view.applyText(label, Color.BLACK, 16f * host.density, 400, 1, 0)
        view.layout(0, 0, 320, 80)
        view.drawBakeText(canvas)
        assertTrue(view.canUseDirectSingleLine)
        assertEquals(1, lines.shapeCount)
        assertTrue(view.directLine != null)
        val reference = BakeText(host.context)
        reference.applyText(label, Color.BLACK, 16f * host.density, 400, 1, 0)
        reference.layout(0, 0, 320, 80)
        val original = Bitmap.createBitmap(320, 80, Bitmap.Config.ARGB_8888)
        reference.drawBakeText(Canvas(original))
        assertTrue(pixels.sameAs(original))
        assertTrue((0 until pixels.height).any { y -> (0 until pixels.width).any { x -> pixels.getPixel(x, y) != 0 } })
        val expected = view.paint.getRunAdvance(label, 0, label.length, 0, label.length, false, label.length)
        assertEquals(expected, view.measuredDirectW, 0.001f)
        view.layout(0, 0, 8, 80)
        view.applyText(label, Color.BLACK, 16f * host.density, 400, 0, 0)
        view.drawBakeText(canvas)
        assertTrue(!view.canUseDirectSingleLine && view.directLine == null)
        view.layout(0, 0, 320, 80)
        view.applyText("Changed", Color.BLACK, 16f * host.density, 400, 1, 0)
        view.drawBakeText(canvas)
        assertEquals(2, lines.shapeCount)
        view.applyText("Changed", Color.BLACK, 18f * host.density, 700, 1, 0)
        view.drawBakeText(canvas)
        assertEquals(3, lines.shapeCount)
        BakeTextLines.fontsChanged()
        view.drawBakeText(canvas)
        assertEquals(4, lines.shapeCount)
        assertTrue(lines.line("ABC \u05d0", view.paint) == null)
        host.releaseViewResources(view)
        assertTrue(view.directLine == null && view.measuredLines == null)
    }
}
