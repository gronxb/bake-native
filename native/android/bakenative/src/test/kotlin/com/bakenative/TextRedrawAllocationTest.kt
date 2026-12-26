package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Drawing an unchanged right-to-left text again makes no object of ours. Android and Robolectric can allocate in
 * Android's own methods, so the same Android calls are measured without our code. An allocation of ours is on one side
 * only. Android 9 is such a case: `TextLine` makes a new `char[]` each time a right-to-left line is measured or drawn.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextRedrawAllocationTest {
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    @Before
    fun hebrewFont() {
        BakeTypefaceCache.registerFont(
            "Bake Parity Hebrew", repositoryFile("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf"),
        )
        BakeTypefaceCache.setDefaultFamily("Bake Parity Hebrew")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** The bytes of one [draw]; the lowest of five rounds counts. */
    private fun bytes(draw: () -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                draw()
                i++
            }
        }
        repeat(10) { run(500) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            run(500)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest / 500.0
    }

    @Test
    fun drawingAWrappedRightToLeftTextAgainMakesNoObject() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val word = "\u05e9\u05dc\u05d5\u05dd"
        view.applyText(
            str = List(6) { word }.joinToString(" "), argb = Color.BLACK, fontSizePx = 20f, weight = 400, maxLines = 0,
            textAlign = 0, direction = 1,
        )
        view.applyFrame(0, 0, 120, 200)
        val canvas = Canvas(Bitmap.createBitmap(120, 200, Bitmap.Config.ARGB_8888))
        view.drawBakeText(canvas)
        val layout = checkNotNull(view.staticLayout)
        assertTrue("SETUP: the text wraps", layout.lineCount > 1)

        // The layout is larger than the text on the screen. Unscaled, its last lines are outside the canvas, and Android
        // does not draw them.
        val toPx = 1f / BakeTextLineBreaker.LAYOUT_SCALE
        assertTrue("SETUP: both sides draw every line", layout.height * toPx <= canvas.height)
        val paint = view.paint
        val metrics = Paint.FontMetrics()
        val android = bytes {
            canvas.save()
            paint.getFontMetrics(metrics)
            for (i in 0 until layout.lineCount) {
                val size = paint.textSize
                paint.textSize = size / toPx
                val left = layout.getLineLeft(i)
                val right = layout.getLineRight(i)
                val save = canvas.save()
                canvas.translate(0f * (left + right), 0f * layout.getLineBaseline(i))
                canvas.scale(toPx, toPx)
                canvas.clipRect(-10000f / toPx, layout.getLineTop(i) - 1f, layout.width + 10000f / toPx, layout.getLineBottom(i) + 1f)
                paint.isUnderlineText = false
                paint.isStrikeThruText = false
                layout.draw(canvas)
                paint.isStrikeThruText = false
                canvas.restoreToCount(save)
                paint.textSize = size
            }
            canvas.restore()
        }
        val ours = bytes { view.drawBakeText(canvas) }
        val planted = bytes {
            view.drawBakeText(canvas)
            kept = Any()
        }
        val measured = "Android $android B, host $ours B, host and one object $planted B"
        println("redraw, $measured")
        assertTrue("SETUP: the same layout was drawn", layout === view.staticLayout)
        // First, so that a red line below never comes from a counter that sees nothing.
        assertEquals("SETUP: one object of 16 B in each redraw is seen, $measured", 16.0, planted - ours, 0.5)
        assertEquals("bytes our code adds to one redraw, $measured", 0.0, ours - android, 0.5)
    }
}
