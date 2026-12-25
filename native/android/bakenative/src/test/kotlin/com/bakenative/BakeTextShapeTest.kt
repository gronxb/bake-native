package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.SpannableString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
    fun drawnLinesComeOnlyFromTheLayoutTheTextWasDrawnWith() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val canvas = Canvas(Bitmap.createBitmap(320, 400, Bitmap.Config.ARGB_8888))
        view.applyText("one two three", Color.BLACK, 16f, 400, 0, 0)
        view.layout(0, 0, 320, 400)
        assertNull(view.drawnLines())
        assertNull(view.staticLayout)
        view.drawBakeText(canvas)
        assertEquals(1, view.drawnLines())
        view.applyText("one\ntwo\nthree", Color.BLACK, 16f, 400, 0, 0)
        assertNull(view.drawnLines())
        view.drawBakeText(canvas)
        assertEquals(3, view.drawnLines())
        view.layout(0, 0, 200, 400)
        assertNull(view.drawnLines())
    }

    @Test
    fun aClippedMixedParagraphLeavesOutTheLinesBelowItsBox() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val canvas = Canvas(Bitmap.createBitmap(320, 400, Bitmap.Config.ARGB_8888))
        view.applyText("one\ntwo\nthree", Color.BLACK, 16f, 400, 0, 0)
        view.styledText = SpannableString("one\ntwo\nthree")
        view.layout(0, 0, 320, 400)
        view.drawBakeText(canvas)
        assertEquals(3, view.drawnLines())
        view.layout(0, 0, 320, checkNotNull(view.staticLayout).getLineTop(2))
        assertEquals(3, view.drawnLines())
        view.box.overflowClip = true
        assertEquals(2, view.drawnLines())
    }

    @Test
    fun aTextDrawnFromTheCoresLinesGivesNoCountOfAnOlderLayout() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val canvas = Canvas(Bitmap.createBitmap(320, 400, Bitmap.Config.ARGB_8888))
        view.applyText("one two", Color.BLACK, 16f, 400, 0, 0)
        view.layout(0, 0, 320, 400)
        view.drawBakeText(canvas)
        assertEquals(1, view.drawnLines())
        val fragments = listOf(
            BakeInlineTextFragment(w = 40f, h = 20f, baseline = 16f, utf16Start = 0, utf16End = 4, line = 0),
            BakeInlineTextFragment(y = 20f, w = 40f, h = 20f, baseline = 36f, utf16Start = 4, utf16End = 7, line = 1),
        )
        view.applyInlinePaint(emptyList(), fragments)
        view.drawBakeText(canvas)
        assertNull(view.drawnLines())
        view.applyInlinePaint(emptyList(), emptyList())
        view.drawBakeText(canvas)
        assertEquals(1, view.drawnLines())
    }

    @Test
    fun aFieldReportsTheLinesOfItsValueAndNoneForItsPlaceholder() {
        val field = BakeTextInput(RuntimeEnvironment.getApplication(), multiline = true)
        field.applyPlaceholder("hint")
        assertNull(field.drawnLines())
        field.setText("a\nb\n")
        val exact = android.view.View.MeasureSpec.EXACTLY
        field.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(320, exact),
            android.view.View.MeasureSpec.makeMeasureSpec(400, exact),
        )
        field.layout(0, 0, 320, 400)
        assertEquals(3, field.drawnLines())
    }

    /** A label of one line, in each box in which it stays whole: the box of its own width, and a wider one. */
    @Test
    fun drawingAMeasuredLabelShapesNothing() {
        val host = BakeViewHost(
            context = RuntimeEnvironment.getApplication(),
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val lines = host.measurer.lines
        val shaped = mutableListOf<String>()
        for ((name, maxLines, maxWidthDp) in listOf(
            Triple("in a row", 0, -1f), Triple("in a column", 0, 300f), Triple("numberOfLines 1", 1, 300f),
        )) {
            val label = "Label $name"
            val sizePx = 16f * host.density
            val before = lines.shapeCount
            val size = host.measureText(label, 16f, 400, maxLines, maxWidthDp)
            val widthDp = if (maxWidthDp > 0f) maxWidthDp else Float.fromBits((size ushr 32).toInt())
            val measured = lines.shapeCount
            val view = host.createViewImpl(VIEW_KIND_TEXT) as BakeText
            view.applyText(label, Color.BLACK, sizePx, 400, maxLines, 0)
            view.layout(0, 0, kotlin.math.ceil(widthDp * host.density).toInt(), 80)
            val canvas = Canvas(Bitmap.createBitmap(1000, 80, Bitmap.Config.ARGB_8888))
            view.drawBakeText(canvas)
            assertTrue("SETUP: $name is drawn as one line", view.canUseDirectSingleLine && view.directLine != null)
            val drawn = lines.shapeCount
            view.drawBakeText(canvas)
            shaped += "$name: measured ${measured - before}, drawn ${drawn - measured}, " +
                "drawn again ${lines.shapeCount - drawn}"
        }
        assertEquals(
            listOf("in a row", "in a column", "numberOfLines 1").map { "$it: measured 1, drawn 0, drawn again 0" },
            shaped,
        )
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
        assertEquals(expected, view.drawnLineW, 0.001f)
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
