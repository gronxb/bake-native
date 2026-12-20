package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.roundToInt

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackdropBlurEdgeBleedTest {
    private fun mirrorIndex(i: Int, len: Int): Int {
        if (len <= 1) return 0
        val period = len * 2
        val m = ((i % period) + period) % period
        return if (m < len) m else period - 1 - m
    }

    /** Reference separable Gaussian blur with `SkTileMode::kMirror`, matching `bake-core`. */
    private fun referenceMirrorBlur(buf: ByteBuffer, w: Int, h: Int, sigmaPx: Float) {
        val sigma = sigmaPx.coerceAtMost(MAX_BACKDROP_BLUR_SIGMA_PX).toDouble()
        val radius = ceil(3.0 * sigma).toInt()
        val kernel = FloatArray(2 * radius + 1)
        var sum = 0.0
        val inv2s2 = 1.0 / (2.0 * sigma * sigma)
        for (i in -radius..radius) {
            val v = exp(-(i * i) * inv2s2)
            kernel[i + radius] = v.toFloat()
            sum += v
        }
        val invSum = (1.0 / sum).toFloat()
        for (i in kernel.indices) kernel[i] *= invSum

        val src = ByteArray(w * h * 4)
        buf.rewind()
        buf.get(src)
        val tmp = FloatArray(w * h * 4)
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                var r = 0f
                var g = 0f
                var b = 0f
                var a = 0f
                for (ki in kernel.indices) {
                    val sx = mirrorIndex(x + ki - radius, w)
                    val off = (row + sx) * 4
                    val kw = kernel[ki]
                    r += (src[off].toInt() and 0xFF) * kw
                    g += (src[off + 1].toInt() and 0xFF) * kw
                    b += (src[off + 2].toInt() and 0xFF) * kw
                    a += (src[off + 3].toInt() and 0xFF) * kw
                }
                val dst = (row + x) * 4
                tmp[dst] = r
                tmp[dst + 1] = g
                tmp[dst + 2] = b
                tmp[dst + 3] = a
            }
        }
        val out = ByteArray(w * h * 4)
        for (y in 0 until h) {
            val row = y * w
            for (x in 0 until w) {
                var r = 0f
                var g = 0f
                var b = 0f
                var a = 0f
                for (ki in kernel.indices) {
                    val sy = mirrorIndex(y + ki - radius, h)
                    val off = (sy * w + x) * 4
                    val kw = kernel[ki]
                    r += tmp[off] * kw
                    g += tmp[off + 1] * kw
                    b += tmp[off + 2] * kw
                    a += tmp[off + 3] * kw
                }
                val dst = (row + x) * 4
                val alpha = a.roundToInt().coerceIn(0, 255)
                out[dst] = r.roundToInt().coerceIn(0, alpha).toByte()
                out[dst + 1] = g.roundToInt().coerceIn(0, alpha).toByte()
                out[dst + 2] = b.roundToInt().coerceIn(0, alpha).toByte()
                out[dst + 3] = alpha.toByte()
            }
        }
        buf.rewind()
        buf.put(out)
    }

    @Test
    fun captureBoundsClampStrictlyToElementBorderBoxAndViewport() {
        // Interior element must not expand outward into surrounding page pixels.
        assertEquals(Rect(40, 60, 140, 100), computeBackdropCaptureBounds(Rect(40, 60, 140, 100), 300, 400))
        // Partially off-screen element clamps strictly to root bounds.
        assertEquals(Rect(0, 10, 80, 50), computeBackdropCaptureBounds(Rect(-20, 10, 80, 50), 300, 400))
        assertEquals(Rect(260, 360, 300, 400), computeBackdropCaptureBounds(Rect(260, 360, 340, 430), 300, 400))
        // Fully off-screen or empty rect returns null.
        assertNull(computeBackdropCaptureBounds(Rect(-100, 0, -10, 50), 300, 400))
        assertNull(computeBackdropCaptureBounds(Rect(10, 10, 10, 50), 300, 400))
        assertNull(computeBackdropCaptureBounds(Rect(0, 0, 50, 50), 0, 400))
    }

    @Test
    fun blurSigmaClampsAtCoreMaximumAndRejectsInvalidValues() {
        assertEquals(40f, computeBackdropBlurSigmaPx(20f, 2f), 0.001f)
        assertEquals(MAX_BACKDROP_BLUR_SIGMA_PX, computeBackdropBlurSigmaPx(30f, 3f), 0.001f)
        assertEquals(0.1f, computeBackdropBlurSigmaPx(0.06f, 1f), 0.001f)
        assertEquals(0f, computeBackdropBlurSigmaPx(0f, 2f), 0.001f)
        assertEquals(0f, computeBackdropBlurSigmaPx(-8f, 2f), 0.001f)
        assertEquals(0f, computeBackdropBlurSigmaPx(Float.NaN, 2f), 0.001f)
        assertEquals(0f, computeBackdropBlurSigmaPx(10f, 0f), 0.001f)
    }

    @Test
    fun captureSkipsPlainForegroundViewsAndPreservesBackdropPaintOrder() {
        val ctx = RuntimeEnvironment.getApplication()
        val root = BakeView(ctx)
        root.applyFrame(0, 0, 20, 20)
        fun layer(color: Int, height: Float) = View(ctx).apply {
            setBackgroundColor(color)
            z = height
            root.addView(this)
            layout(0, 0, 20, 20)
        }
        val foreground = layer(Color.RED, 3f)
        layer(Color.BLUE, 1f)
        layer(Color.GREEN, 0f)
        val glass = BakeView(ctx)
        glass.z = 2f
        glass.setBackdropBlurRadius(2f)
        root.addView(glass)
        glass.applyFrame(0, 0, 20, 20)
        layer(Color.YELLOW, 2f)

        refreshBackdropBlur(glass, root, Color.WHITE, 1f) { _, _, _, _ -> }
        assertEquals(Color.BLUE, glass.backdropBlur!!.bitmap!!.getPixel(10, 10))
        assertEquals(View.VISIBLE, foreground.visibility)
        val frame = Bitmap.createBitmap(20, 20, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(frame))
        assertEquals(Color.RED, frame.getPixel(10, 10))
    }

    @Test
    fun backdropBlurOverDarkBoxOnWhiteRootDoesNotBleedWhiteAtEdges() {
        val ctx = RuntimeEnvironment.getApplication()
        val root = BakeView(ctx)
        root.applyVisual(
            bgArgb = Color.WHITE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )
        val darkBox = BakeView(ctx)
        darkBox.applyVisual(
            bgArgb = Color.rgb(29, 78, 216),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )
        val glass = BakeView(ctx)
        glass.setBackdropBlurRadius(20f)
        darkBox.addView(glass)
        root.addView(darkBox)

        root.applyFrame(0, 0, 200, 160)
        darkBox.applyFrame(40, 40, 140, 100)
        glass.applyFrame(0, 0, 100, 60)

        var capturedDims = Pair(0, 0)
        var usedSigma = 0f
        refreshBackdropBlur(
            target = glass,
            snapshotRoot = root,
            fallbackBgArgb = Color.WHITE,
            density = 2f,
        ) { buf, w, h, sigma ->
            capturedDims = Pair(w, h)
            usedSigma = sigma
            referenceMirrorBlur(buf, w, h, sigma)
        }

        // Capture must stay strictly 100x60 (no outward expansion into the white root).
        assertEquals(Pair(100, 60), capturedDims)
        assertEquals(40f, usedSigma, 0.01f)
        val bmp = glass.backdropBlur!!.bitmap!!
        assertEquals(0f, glass.backdropBlur!!.offsetXPx, 0.001f)
        assertEquals(0f, glass.backdropBlur!!.offsetYPx, 0.001f)

        val center = bmp.getPixel(50, 30)
        val samples = listOf(
            "left" to bmp.getPixel(0, 30),
            "right" to bmp.getPixel(99, 30),
            "top" to bmp.getPixel(50, 0),
            "bottom" to bmp.getPixel(50, 59),
            "topLeft" to bmp.getPixel(0, 0),
            "bottomRight" to bmp.getPixel(99, 59),
        )
        for ((name, px) in samples) {
            assertTrue(
                "$name pixel #${Integer.toHexString(px)} must match center #${Integer.toHexString(center)} without white bleed",
                abs(Color.red(px) - Color.red(center)) <= 2 &&
                    abs(Color.green(px) - Color.green(center)) <= 2 &&
                    abs(Color.blue(px) - Color.blue(center)) <= 2,
            )
            assertEquals(29, Color.red(px))
            assertEquals(78, Color.green(px))
            assertEquals(216, Color.blue(px))
        }
    }
}
