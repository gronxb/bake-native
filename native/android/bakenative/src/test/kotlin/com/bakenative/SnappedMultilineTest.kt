package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
class SnappedMultilineTest {
    @Test
    @Config(qualifiers = "xhdpi")
    fun forcedBreakAtTwoTimes() = checkEdges(2)

    @Test
    @Config(qualifiers = "xxhdpi")
    fun forcedBreakAtThreeTimes() = checkEdges(3)

    private fun checkEdges(scale: Int) {
        val label = BakeText(RuntimeEnvironment.getApplication())
        assertEquals(scale.toFloat(), label.resources.displayMetrics.density, 0f)
        val longest = "after a forced break"
        var advance = 0f
        // Use the actual font of the host. Keep at least one shrinking edge pair.
        for (step in 0 until 32) {
            label.applyText(
                str = "wraps\n$longest", argb = Color.BLACK, fontSizePx = (16f + step / 32f) * scale,
                weight = 400, maxLines = 0, textAlign = 0, lineHeightPx = 24f * scale,
            )
            advance = label.paint.measureText(longest)
            if (advance - floor(advance) in 0.4f..0.9f) break
        }
        assertTrue(advance - floor(advance) in 0.4f..0.9f)
        fun hasFinalWord(left: Int, width: Int): Boolean {
            val height = 48 * scale
            label.applyFrame(left, 0, left + width, height)
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            label.draw(Canvas(bitmap))
            // Only "break" can put ink in the rightmost eighth of line two.
            return (height / 2 until height).any { y ->
                (width * 7 / 8 until width).any { x -> Color.red(bitmap.getPixel(x, y)) < 160 }
            }
        }
        assertTrue(hasFinalWord(0, ceil(advance).toInt()))
        assertFalse(hasFinalWord(0, floor(advance).toInt() - 20 * scale))
        var shrank = false
        for (x in listOf(101.878f, 101.125f, 101.375f, 101 + 0.51f / scale, 101 + 0.49f / scale)) {
            val left = (x * scale).roundToInt()
            val right = (x * scale + advance).roundToInt()
            shrank = shrank || right - left < advance
            val note = "x=$x scale=$scale advance=$advance width=${right - left}"
            assertTrue(note, hasFinalWord(left, right - left))
            assertEquals(note, 2, label.dumpLineCount())
        }
        assertTrue(shrank)
    }
}
