package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Not for `main`: prints what one redraw of the text of `TextRedrawAllocationTest` costs, and what Android's part is. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RtlLineProbeAllocationTest {
    private val bean = allocationCounter()

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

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
    fun rightToLeftLines() {
        BakeTypefaceCache.registerFont(
            "Bake Parity Hebrew", repositoryFile("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf"),
        )
        BakeTypefaceCache.setDefaultFamily("Bake Parity Hebrew")
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = List(6) { "\u05e9\u05dc\u05d5\u05dd" }.joinToString(" "), argb = Color.BLACK, fontSizePx = 20f,
            weight = 400, maxLines = 0, textAlign = 0, direction = 1,
        )
        view.applyFrame(0, 0, 120, 200)
        val canvas = Canvas(Bitmap.createBitmap(120, 200, Bitmap.Config.ARGB_8888))
        view.drawBakeText(canvas)
        val layout = checkNotNull(view.staticLayout)
        assertEquals("SETUP: lines", 3, layout.lineCount)
        assertEquals("SETUP: letters in the first line", 9, layout.getLineVisibleEnd(0))

        val line = Canvas(Bitmap.createBitmap(layout.width, layout.getLineBottom(0) - 1, Bitmap.Config.ARGB_8888))
        println(
            "rtl line, Android ${Build.VERSION.SDK_INT}: Android's getLineLeft ${bytes { layout.getLineLeft(0) }} B, " +
                "Android's draw of one line ${bytes { layout.draw(line) }} B, " +
                "redraw of the host ${bytes { view.drawBakeText(canvas) }} B",
        )
    }
}
