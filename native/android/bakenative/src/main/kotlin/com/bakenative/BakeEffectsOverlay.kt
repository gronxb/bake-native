package com.bakenative

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.text.TextPaint
import java.nio.ByteBuffer
import kotlin.math.roundToInt

/** Box shadows, outlines and complex gradients rasterized by bake_core::paint_effects. */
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
    ) {
        val requiredBytes = widthPx.toLong() * heightPx.toLong() * 4L
        if (widthPx <= 0 || heightPx <= 0 || requiredBytes <= 0L || rgba.limit().toLong() < requiredBytes) {
            clear()
            return
        }
        this.outsetLeftPx = outsetLeftPx
        this.outsetTopPx = outsetTopPx
        this.outsetRightPx = outsetRightPx
        this.outsetBottomPx = outsetBottomPx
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
        val had = bitmap != null
        bitmap = null
        outsetLeftPx = 0f
        outsetTopPx = 0f
        outsetRightPx = 0f
        outsetBottomPx = 0f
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
    /** The share of the text color's alpha for a shadow without a color of its own, or below 0. Then [colorArgb] is not used. */
    val textAlpha: Float = -1f,
) {
    val followsText: Boolean get() = textAlpha >= 0f

    fun colorOn(textArgb: Int): Int {
        if (!followsText) return colorArgb
        val alpha = (((textArgb ushr 24) and 0xFF) * textAlpha).roundToInt().coerceIn(0, 255)
        return (alpha shl 24) or (textArgb and 0x00FF_FFFF)
    }
}

/**
 * Parses semicolon-delimited `dxDp,dyDp,blurDp,colorArgb` text-shadow layers emitted by
 * `bake-host-android` into device-pixel [BakeTextShadow] records. In place of `colorArgb`, `c1` is the color of the
 * text and `c0.5` that color with half of its alpha.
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
                val textAlpha = if (fields[3].startsWith('c')) fields[3].substring(1).toFloatOrNull() else null
                val argb = if (textAlpha != null) 0 else fields[3].toLongOrNull()?.toInt()
                if (dx != null && dy != null && blur != null && argb != null) {
                    out.add(
                        BakeTextShadow(
                            dxPx = dx * density,
                            dyPx = dy * density,
                            blurPx = (blur.coerceAtLeast(0f)) * density,
                            colorArgb = argb,
                            textAlpha = textAlpha ?: -1f,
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
internal inline fun drawBakeTextShadows(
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
        val argb = s.colorOn(basePaint.color)
        if ((argb ushr 24) == 0) continue
        shadowPaint.color = argb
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
