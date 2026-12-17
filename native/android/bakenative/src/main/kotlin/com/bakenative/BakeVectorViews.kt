package com.bakenative

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.util.LruCache
import android.view.View
import java.nio.ByteBuffer
import kotlin.math.max

/**
 * Sparkline chart view (1.5dp rounded stroke + 3dp end dot).
 */
class BakeChart(context: Context) : View(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0

    private val path = Path()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG)
    private val density = context.resources.displayMetrics.density
    private var hasPoints = false
    private var endX = 0f
    private var endY = 0f

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) return
        val moved = frameL != l || frameT != t
        frameL = l; frameT = t; frameR = r; frameB = b
        layout(l, t, r, b)
        if (moved) (parent as? View)?.invalidate()
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    fun applyChart(points: FloatArray, colorArgb: Int) {
        stroke.color = colorArgb
        dot.color = colorArgb
        path.rewind()
        hasPoints = points.size >= 2 && (points.size % 2 == 0)
        if (hasPoints) {
            path.moveTo(points[0], points[1])
            var i = 2
            while (i < points.size) {
                path.lineTo(points[i], points[i + 1])
                i += 2
            }
            endX = points[points.size - 2]
            endY = points[points.size - 1]
        }
        invalidate()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        if (!hasPoints || width <= 0 || height <= 0) return
        val drawing = canvas.save()
        canvas.scale(density, density)
        val clipped = canvas.save()
        canvas.clipRect(0f, 0f, width.toFloat() / density, height.toFloat() / density)
        canvas.drawPath(path, stroke)
        canvas.restoreToCount(clipped)
        canvas.drawCircle(endX, endY, 3f, dot)
        canvas.restoreToCount(drawing)
    }
}

class BakeSvgView(context: Context) : View(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)

    private companion object {
        private val svgCache = object : LruCache<String, Bitmap>(128) {}

        private fun parseNamedColor(name: String): Int? = try {
            Color.parseColor(name)
        } catch (_: Throwable) {
            null
        }
    }

    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var bitmap: Bitmap? = null
    private val dstRect = Rect()
    private val bmpPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private var currentColorArgb: Int = 0
    private var hasCurrentColor: Boolean = false
    private var hasVectorFastPath: Boolean = false
    private var hasVectorFill: Boolean = false
    private var hasVectorStroke: Boolean = false
    private var vectorVbX: Float = 0f
    private var vectorVbY: Float = 0f
    private var vectorVbW: Float = 0f
    private var vectorVbH: Float = 0f
    private val vectorPath = Path()
    private val vectorStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.BUTT
        strokeJoin = Paint.Join.MITER
    }
    private val vectorFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    var svgXml: String = ""
        private set

    private var viewportWidth = 0f
    private var viewportHeight = 0f

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        applySvgFrame(l, t, r, b, (r - l).toFloat(), (b - t).toFloat())
    }

    internal fun applySvgFrame(l: Int, t: Int, r: Int, b: Int, w: Float, h: Float) {
        // The bitmap is whole pixels, but viewBox scaling uses the unrounded viewport.
        val sizeChanged = viewportWidth != w || viewportHeight != h || frameR - frameL != r - l || frameB - frameT != b - t
        if (!sizeChanged && frameL == l && frameT == t && width == r - l && height == b - t) return
        viewportWidth = w
        viewportHeight = h
        frameL = l; frameT = t; frameR = r; frameB = b
        layout(l, t, r, b)
        if (sizeChanged && svgXml.isNotEmpty()) {
            if (!hasVectorFastPath) rasterizeIfNeeded()
            invalidate()
        }
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    fun applySvg(xml: String) {
        applySvgWithColor(xml, currentColorArgb, hasCurrentColor)
    }

    internal fun applySvgWithColor(xml: String, colorArgb: Int, hasColor: Boolean = true) {
        val effectiveHasColor = hasColor && colorArgb != 0
        if (svgXml != xml || currentColorArgb != colorArgb || hasCurrentColor != effectiveHasColor) {
            svgXml = xml
            currentColorArgb = colorArgb
            hasCurrentColor = effectiveHasColor
            if (!tryBuildVectorPolyline(xml)) {
                hasVectorFastPath = false
                rasterizeIfNeeded()
            }
            invalidate()
        }
    }

    private fun tryBuildVectorPolyline(xml: String): Boolean {
        val parsed = BakeSvgParser.parseSimpleSvgPolyline(
            xml = xml,
            currentColorArgb = currentColorArgb,
            hasCurrentColor = hasCurrentColor,
            namedColorParser = ::parseNamedColor,
        ) ?: return false

        vectorPath.reset()
        val pts = parsed.points
        vectorPath.moveTo(pts[0], pts[1])
        var i = 2
        while (i < pts.size) {
            vectorPath.lineTo(pts[i], pts[i + 1])
            i += 2
        }
        if (parsed.closed) vectorPath.close()

        vectorVbX = parsed.vbX
        vectorVbY = parsed.vbY
        vectorVbW = parsed.vbW
        vectorVbH = parsed.vbH
        hasVectorFill = parsed.hasFill
        if (hasVectorFill) {
            vectorFillPaint.color = parsed.fillArgb
        }
        hasVectorStroke = parsed.hasStroke
        if (hasVectorStroke) {
            vectorStrokePaint.color = parsed.strokeArgb
            vectorStrokePaint.strokeWidth = parsed.strokeWidth
            vectorStrokePaint.strokeCap = when (parsed.cap) {
                BakeSvgCap.BUTT -> Paint.Cap.BUTT
                BakeSvgCap.ROUND -> Paint.Cap.ROUND
                BakeSvgCap.SQUARE -> Paint.Cap.SQUARE
            }
            vectorStrokePaint.strokeJoin = when (parsed.join) {
                BakeSvgJoin.MITER -> Paint.Join.MITER
                BakeSvgJoin.ROUND -> Paint.Join.ROUND
                BakeSvgJoin.BEVEL -> Paint.Join.BEVEL
            }
        }
        hasVectorFastPath = true
        bitmap = null
        return true
    }

    private fun rasterizeIfNeeded() {
        val w = frameR - frameL
        val h = frameB - frameT
        if (svgXml.isEmpty() || w <= 0 || h <= 0) {
            bitmap = null
            return
        }
        val dpr = resources.displayMetrics.density.coerceAtLeast(1f)
        val colorKey = if (hasCurrentColor) currentColorArgb else 0
        val key = "${w}x${h}:$viewportWidth:$viewportHeight:$dpr:$colorKey:$svgXml"
        val cached = svgCache.get(key)
        if (cached != null) {
            bitmap = cached
            return
        }
        val bytes = try {
            BakeNativeRootView.rasterizeSvgViewport(
                svgXml, w, h, viewportWidth / dpr, viewportHeight / dpr, dpr, colorKey,
            )
        } catch (_: Throwable) {
            null
        } ?: return
        if (bytes.size < w * h * 4) return
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        bmp.copyPixelsFromBuffer(ByteBuffer.wrap(bytes))
        svgCache.put(key, bmp)
        bitmap = bmp
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(max(0, frameR - frameL), max(0, frameB - frameT))
    }

    override fun onDraw(canvas: Canvas) {
        if (BackdropCaptureSuppression.isHidden(this)) return
        if (hasVectorFastPath) {
            if (width <= 0 || height <= 0 || vectorVbW <= 0f || vectorVbH <= 0f) return
            val fit = BakeSvgParser.computeViewBoxFitTransform(
                viewportWidth, viewportHeight, vectorVbX, vectorVbY, vectorVbW, vectorVbH,
            )
            val save = canvas.save()
            canvas.translate(fit.tx, fit.ty)
            canvas.scale(fit.scale, fit.scale)
            if (hasVectorFill) canvas.drawPath(vectorPath, vectorFillPaint)
            if (hasVectorStroke) canvas.drawPath(vectorPath, vectorStrokePaint)
            canvas.restoreToCount(save)
            return
        }
        val bmp = bitmap ?: return
        dstRect.set(0, 0, width, height)
        canvas.drawBitmap(bmp, null, dstRect, bmpPaint)
    }
}
