package com.bakenative

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable

internal object BakeSvgPath {
    fun parse(d: String): Path {
        val p = Path()
        p.fillType = Path.FillType.WINDING
        BakeSvgPathParser.parse(d, object : BakeSvgPathSink {
            override fun moveTo(x: Float, y: Float) = p.moveTo(x, y)
            override fun lineTo(x: Float, y: Float) = p.lineTo(x, y)
            override fun cubicTo(x1: Float, y1: Float, x2: Float, y2: Float, x: Float, y: Float) =
                p.cubicTo(x1, y1, x2, y2, x, y)
            override fun quadTo(x1: Float, y1: Float, x: Float, y: Float) = p.quadTo(x1, y1, x, y)
            override fun close() = p.close()
        })
        return p
    }
}

internal class BakePathIcon(d: String, color: Int, density: Float) : Drawable() {
    private val path: Path? = runCatching { BakeSvgPath.parse(d) }.getOrNull()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
    private val size = Math.round(24f * density)
    private val m = Matrix()
    private val scaled = Path()

    override fun getIntrinsicWidth() = size
    override fun getIntrinsicHeight() = size

    override fun draw(canvas: Canvas) {
        val p = path ?: return
        val b = bounds
        m.setScale(b.width() / 24f, b.height() / 24f)
        m.postTranslate(b.left.toFloat(), b.top.toFloat())
        p.transform(m, scaled)
        canvas.drawPath(scaled, paint)
    }

    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
