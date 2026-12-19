package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import kotlin.math.roundToInt

/** Bitmap PorterDuff `DST_IN` compositor for `BakeView` and `BakeText`. */
internal class BakeMaskDrawer {
    private companion object {
        const val MAX_MASK_BITMAP_DIM = 4096
    }

    private val tilePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val dstInPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
    }
    private val matrix = Matrix()
    private val dstRect = RectF()

    private var sizeMode: Int = 0
    private var repeatMode: Int = 3
    private var widthAuto: Boolean = true
    private var heightAuto: Boolean = true
    private var widthPct: Float = 0f
    private var widthPx: Float = 0f
    private var heightPct: Float = 0f
    private var heightPx: Float = 0f
    private var posXPct: Float = 0f
    private var posXPx: Float = 0f
    private var posYPct: Float = 0f
    private var posYPx: Float = 0f

    private var active: Boolean = false
    private var sourceBitmap: Bitmap? = null
    private var naturalWDp: Float = 0f
    private var naturalHDp: Float = 0f

    private var composedMask: Bitmap? = null
    private var composedW: Int = 0
    private var composedH: Int = 0
    private var composedDensity: Float = 0f

    val isActive: Boolean get() = active

    fun clear() {
        active = false
        sourceBitmap = null
        naturalWDp = 0f
        naturalHDp = 0f
        invalidateComposed()
    }

    private fun invalidateComposed() {
        composedMask = null
        composedW = 0
        composedH = 0
        composedDensity = 0f
    }

    internal fun applyBitmapForTest(bitmap: Bitmap, naturalWDp: Float, naturalHDp: Float) =
        applyBitmap(bitmap, naturalWDp, naturalHDp)

    /** Apply an already-decoded bitmap without an asset or network loader. */
    internal fun applyBitmap(
        bitmap: Bitmap,
        naturalWDp: Float,
        naturalHDp: Float,
        sizeMode: Int = 2,
        repeatMode: Int = 0,
        posXPct: Float = 0.5f,
        posYPct: Float = 0.5f,
        widthAuto: Boolean = true,
        heightAuto: Boolean = true,
        widthPct: Float = 0f,
        widthPx: Float = 0f,
        heightPct: Float = 0f,
        heightPx: Float = 0f,
        posXPx: Float = 0f,
        posYPx: Float = 0f,
    ) {
        this.active = true
        this.sizeMode = sizeMode
        this.repeatMode = repeatMode
        this.widthAuto = widthAuto
        this.heightAuto = heightAuto
        this.widthPct = widthPct
        this.widthPx = widthPx
        this.heightPct = heightPct
        this.heightPx = heightPx
        this.posXPct = posXPct
        this.posXPx = posXPx
        this.posYPct = posYPct
        this.posYPx = posYPx
        this.naturalWDp = naturalWDp
        this.naturalHDp = naturalHDp
        this.sourceBitmap = bitmap
        invalidateComposed()
    }

    /** Composites the tiled mask onto the active `saveLayer` using `PorterDuff.Mode.DST_IN`. */
    fun drawMask(canvas: Canvas, w: Float, h: Float, density: Float) {
        val rawW = w.roundToInt()
        val rawH = h.roundToInt()
        if (rawW <= 0 || rawH <= 0) return
        val maxDim = maxOf(rawW, rawH)
        val downscale = if (maxDim > MAX_MASK_BITMAP_DIM) {
            MAX_MASK_BITMAP_DIM.toFloat() / maxDim.toFloat()
        } else {
            1f
        }
        val bw = (rawW * downscale).roundToInt().coerceIn(1, MAX_MASK_BITMAP_DIM)
        val bh = (rawH * downscale).roundToInt().coerceIn(1, MAX_MASK_BITMAP_DIM)
        val mask = ensureComposedMask(bw, bh, density * downscale)
        if (mask != null) {
            if (bw == rawW && bh == rawH) {
                canvas.drawBitmap(mask, 0f, 0f, dstInPaint)
            } else {
                dstRect.set(0f, 0f, w, h)
                canvas.drawBitmap(mask, null as Rect?, dstRect, dstInPaint)
            }
        } else {
            canvas.drawColor(0x00000000, PorterDuff.Mode.CLEAR)
        }
    }

    private fun ensureComposedMask(bw: Int, bh: Int, density: Float): Bitmap? {
        val existing = composedMask
        if (existing != null && composedW == bw && composedH == bh && composedDensity == density) {
            return existing
        }
        val baseBmp = sourceBitmap ?: return null
        if (baseBmp.width <= 0 || baseBmp.height <= 0) return null

        val layout = computeMaskLayout(
            boxW = bw.toFloat(),
            boxH = bh.toFloat(),
            bitmapW = baseBmp.width,
            bitmapH = baseBmp.height,
            naturalWDp = naturalWDp,
            naturalHDp = naturalHDp,
            density = density,
            sizeMode = sizeMode,
            repeatMode = repeatMode,
            widthAuto = widthAuto,
            heightAuto = heightAuto,
            widthPct = widthPct,
            widthPx = widthPx,
            heightPct = heightPct,
            heightPx = heightPx,
            posXPct = posXPct,
            posXPx = posXPx,
            posYPct = posYPct,
            posYPx = posYPx,
        ) ?: return null

        val out = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
        val maskCanvas = Canvas(out)
        for (r in layout.rowStart..layout.rowEnd) {
            for (c in layout.colStart..layout.colEnd) {
                matrix.setScale(layout.scaleX, layout.scaleY)
                matrix.postTranslate(layout.originX + c * layout.drawW, layout.originY + r * layout.drawH)
                maskCanvas.drawBitmap(baseBmp, matrix, tilePaint)
            }
        }
        composedMask = out
        composedW = bw
        composedH = bh
        composedDensity = density
        return out
    }
}
