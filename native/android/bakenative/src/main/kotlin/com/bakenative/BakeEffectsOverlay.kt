package com.bakenative

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.text.TextPaint
import java.nio.ByteBuffer
import kotlin.math.abs

/**
 * Offscreen Skia-parity CSS effects & radial/conic gradient bitmap overlay rasterized by
 * `bake_core::paint_effects` (box-shadow outer/multiple/inset, outline, radial/conic gradients,
 * and CSS filter chains).
 */
internal class BakeEffectsOverlay {
    var bitmap: Bitmap? = null
        private set
    var outsetLeftPx: Float = 0f
        private set
    var outsetTopPx: Float = 0f
        private set
    var outsetRightPx: Float = 0f
        private set
    var outsetBottomPx: Float = 0f
        private set
    var suppressChildren: Boolean = false
        private set

    private val drawPaint = Paint()

    val isActive: Boolean
        get() = bitmap != null

    fun update(
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
        suppressChildren: Boolean,
    ) {
        this.outsetLeftPx = outsetLeftPx
        this.outsetTopPx = outsetTopPx
        this.outsetRightPx = outsetRightPx
        this.outsetBottomPx = outsetBottomPx
        this.suppressChildren = suppressChildren
        val prev = bitmap
        val bmp = if (prev != null && prev.width == widthPx && prev.height == heightPx && prev.isMutable) {
            prev
        } else {
            Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
        }
        rgba.rewind()
        bmp.copyPixelsFromBuffer(rgba)
        bitmap = bmp
    }

    fun clear(): Boolean {
        val had = bitmap != null || suppressChildren
        bitmap = null
        outsetLeftPx = 0f
        outsetTopPx = 0f
        outsetRightPx = 0f
        outsetBottomPx = 0f
        suppressChildren = false
        return had
    }

    fun draw(canvas: Canvas) {
        val bmp = bitmap ?: return
        canvas.drawBitmap(bmp, -outsetLeftPx, -outsetTopPx, drawPaint)
    }
}

/** Parsed CSS `text-shadow` layer in device pixels. */
internal data class BakeTextShadow(
    val dxPx: Float,
    val dyPx: Float,
    val blurPx: Float,
    val colorArgb: Int,
)

/**
 * Parses semicolon-delimited `dxDp,dyDp,blurDp,colorArgb` text-shadow layers emitted by
 * `bake-host-android` into device-pixel [BakeTextShadow] records.
 */
internal fun parseBakeTextShadows(spec: String, density: Float): List<BakeTextShadow> {
    if (spec.isEmpty()) return emptyList()
    val out = ArrayList<BakeTextShadow>()
    var start = 0
    val len = spec.length
    while (start < len) {
        val semi = spec.indexOf(';', start).let { if (it < 0) len else it }
        if (semi > start) {
            val part = spec.substring(start, semi)
            val fields = part.split(',')
            if (fields.size == 4) {
                val dx = fields[0].toFloatOrNull()
                val dy = fields[1].toFloatOrNull()
                val blur = fields[2].toFloatOrNull()
                val argb = fields[3].toLongOrNull()?.toInt()
                if (dx != null && dy != null && blur != null && argb != null) {
                    out.add(
                        BakeTextShadow(
                            dxPx = dx * density,
                            dyPx = dy * density,
                            blurPx = (blur.coerceAtLeast(0f)) * density,
                            colorArgb = argb,
                        ),
                    )
                }
            }
        }
        start = semi + 1
    }
    return out
}

/**
 * Draws CSS `text-shadow` layers back-to-front behind foreground text using Skia's Gaussian
 * `BlurMaskFilter` (`sigma = blur / 2`, matching Blink/Skia).
 */
internal fun drawBakeTextShadows(
    canvas: Canvas,
    shadows: List<BakeTextShadow>,
    basePaint: TextPaint,
    shadowPaint: TextPaint,
    drawRun: (Canvas, TextPaint, Float, Float) -> Unit,
) {
    if (shadows.isEmpty()) return
    shadowPaint.set(basePaint)
    shadowPaint.shader = null
    for (i in shadows.size - 1 downTo 0) {
        val s = shadows[i]
        val alpha = (s.colorArgb ushr 24) and 0xFF
        if (alpha == 0) continue
        shadowPaint.color = s.colorArgb
        val sigma = s.blurPx * 0.5f
        shadowPaint.maskFilter = if (sigma > 0.05f) {
            BlurMaskFilter(sigma, BlurMaskFilter.Blur.NORMAL)
        } else {
            null
        }
        drawRun(canvas, shadowPaint, s.dxPx, s.dyPx)
    }
    shadowPaint.maskFilter = null
}

internal fun textShadowSpecsEqual(a: List<BakeTextShadow>, b: List<BakeTextShadow>): Boolean {
    if (a.size != b.size) return false
    for (i in a.indices) {
        val sa = a[i]
        val sb = b[i]
        if (sa.colorArgb != sb.colorArgb ||
            abs(sa.dxPx - sb.dxPx) > 1e-4f ||
            abs(sa.dyPx - sb.dyPx) > 1e-4f ||
            abs(sa.blurPx - sb.blurPx) > 1e-4f
        ) {
            return false
        }
    }
    return true
}
