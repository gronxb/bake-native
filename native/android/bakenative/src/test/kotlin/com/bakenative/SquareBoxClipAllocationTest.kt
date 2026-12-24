package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A box without a radius cuts its text by a rectangle: no path, and no byte beyond Android's own `clipRect`.
 * `TextOverflowClipTest.aSquareBoxIsCutWithoutAllocating` asks the same in a JVM with C2, which can remove an object
 * that does not leave the method. So the same question is asked here without C2.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SquareBoxClipAllocationTest {
    private enum class Cutter { ANDROID, HOST, HOST_AND_ONE_OBJECT }

    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    private fun bytesOf1000Cuts(cutter: Cutter): Long {
        val canvas = Canvas(Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888))
        val box = BakeBoxVisual()
        box.applyVisual(0, 0f, 0f, 0f, 0f, 14f, 0, 0, true)
        box.applyBorderWidths(top = 2f, right = 14f, bottom = 10f, left = 6f)
        fun cut(count: Int) {
            var i = 0
            while (i < count) {
                if (cutter == Cutter.ANDROID) canvas.clipRect(6f, 2f, W - 14f, H - 10f)
                else box.clipToPaddingBox(canvas, W.toFloat(), H.toFloat())
                if (cutter == Cutter.HOST_AND_ONE_OBJECT) kept = Any()
                i++
            }
        }
        repeat(10) { cut(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            cut(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        val left = canvas.clipBounds
        assertEquals("the cut", "6 2 ${W - 14} ${H - 10}", "${left.left} ${left.top} ${left.right} ${left.bottom}")
        return lowest
    }

    @Test
    fun aSquareCutAddsNoAllocation() {
        val android = bytesOf1000Cuts(Cutter.ANDROID)
        val ours = bytesOf1000Cuts(Cutter.HOST)
        val more = bytesOf1000Cuts(Cutter.HOST_AND_ONE_OBJECT)
        val measured = "1000 cuts: Android $android B, host $ours B, host and one object $more B"
        println("square box, $measured")
        assertEquals("Our code adds bytes, $measured", android, ours)
        assertTrue("One object of 16 B in each cut must be seen, $measured", more >= ours + 16_000)
    }

    private companion object {
        const val W = 150
        const val H = 90
    }
}
