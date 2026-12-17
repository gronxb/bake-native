package com.bakenative

import android.app.ActionBar
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toolbar
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.WeakHashMap
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/** Tracks CSS `touch-action` bits passed via `bake-core` handler masks on native views. */
internal object BakeTouchAction {
    const val NONE = HANDLER_TOUCH_ACTION_NONE
    const val PAN_X = HANDLER_TOUCH_ACTION_PAN_X
    const val PAN_Y = HANDLER_TOUCH_ACTION_PAN_Y
    const val MASK = NONE or PAN_X or PAN_Y

    private val viewMasks = WeakHashMap<View, Int>()

    fun set(view: View, handlerMask: Int) {
        val bits = handlerMask and MASK
        if (bits == 0) viewMasks.remove(view) else viewMasks[view] = bits
    }

    fun get(view: View): Int = viewMasks[view] ?: 0
}

/**
 * The CSS box (background, `background-clip`, radii, border) of a view that draws other content
 * in `onDraw` (a chart, an SVG, a platform control, a list): set as the view's background, which
 * Android draws under the content and, in a scrolled view, fixed to the visible box.
 */
internal class BakeBoxDrawable : Drawable() {
    val box = BakeBoxVisual()

    /** Applies the core's visual and returns whether there is anything to draw. */
    fun apply(bgArgb: Int, rTL: Float, rTR: Float, rBR: Float, rBL: Float, borderWidthPx: Float, borderArgb: Int, borderStyle: Int): Boolean {
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, false)
        invalidateSelf()
        return box.hasDrawableContent
    }

    fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidateSelf()
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        val w = b.width().toFloat()
        val h = b.height().toFloat()
        val save = canvas.save()
        canvas.translate(b.left.toFloat(), b.top.toFloat())
        box.drawBackground(canvas, w, h)
        box.drawBorder(canvas, w, h)
        canvas.restoreToCount(save)
    }

    override fun setAlpha(alpha: Int) {}
    override fun setColorFilter(colorFilter: ColorFilter?) {}
    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}

/** Sets `view`'s background to its CSS box (`drawable`), or none when the box draws nothing. */
internal fun View.applyBoxBackground(
    drawable: BakeBoxDrawable, bgArgb: Int, rTL: Float, rTR: Float, rBR: Float, rBL: Float,
    borderWidthPx: Float, borderArgb: Int, borderStyle: Int,
) {
    val draws = drawable.apply(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
    val next = if (draws) drawable else null
    if (background !== next) background = next
}

/** Shared CSS box visual renderer (background fill, gradient, rounded radii, and border stroke). */
internal class BakeBoxVisual {
    // Paint and Path own native allocations. Keep each resource local to its box,
    // but only create it for a style that uses it.
    private var fill: Paint? = null
    private var gradient: Paint? = null
    private var stroke: Paint? = null
    private val rect = RectF()
    private var shape: Path? = null
    private val clipPath: Path get() = shape ?: Path().also { shape = it }
    val radii = FloatArray(8)
    private val clampedRadii = FloatArray(8)

    var hasBg = false
        private set
    var bgArgb = Color.BLACK
        private set
    var hasUniformRadius = true
        private set
    var uniformRadiusPx = 0f
        private set
    var hasAnyRadius = false
        private set
    var borderWidthPx = 0f
        private set
    var hasBorder = false
        private set
    var borderSidesMask = 0x0F
        private set
    var overflowClip = false
        internal set
    /** `background-clip: padding-box` (bit 8 of borderStyle): the background inside the border. */
    var paddingBoxClip = false
        private set
    /** Spread-only `box-shadow` ring (bit 9 of borderStyle): painted outside the border box. */
    var borderIsRing = false
        private set
    /** The border width of each side, px: left, top, right, bottom. */
    private val sideWidths = FloatArray(4)
    private var solidBorder = true
    private var ring: Paint? = null
    private var ringShape: Path? = null
    private var shadow: Paint? = null
    var hasShadow = false
        private set
    private var shadowColorArgb = 0
    private var shadowOffsetXPx = 0f
    private var shadowOffsetYPx = 0f
    private var shadowRadiusPx = 0f
    private var shadowOpacity = 0f

    /** A solid border whose sides are not all as wide (`border-width: 2px 8px`): drawn as a ring. */
    val hasUnequalSides: Boolean
        get() {
            var first = -1f
            for (w in sideWidths) if (w > 0f) { if (first < 0f) first = w else if (w != first) return true }
            return false
        }

    var gradStopCount = 0
        private set
    private var gradAngleDeg = 180f
    private val gradColors = IntArray(4)
    private val gradStops = FloatArray(4)
    private var gradDirty = false
    private var gradShaderW = -1f
    private var gradShaderH = -1f

    val hasDrawableContent: Boolean get() = hasBg || gradStopCount >= 2 || hasBorder || hasShadow

    fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        borderStyle: Int,
        overflowClip: Boolean,
    ) {
        val borderStyleKind = borderStyle and 0x0F
        val sidesRaw = (borderStyle ushr 4) and 0x0F
        borderSidesMask = if (sidesRaw == 0) 0x0F else sidesRaw
        borderIsRing = (borderStyle and 0x200) != 0
        paddingBoxClip = !borderIsRing && (borderStyle and 0x100) != 0 && sidesRaw != 0 && borderWidthPx > 0f
        solidBorder = borderStyleKind == 0
        // Every side in the mask as wide as the widest; `applyBorderWidths` follows when they differ.
        sideWidths[0] = if ((borderSidesMask and 8) != 0) borderWidthPx else 0f
        sideWidths[1] = if ((borderSidesMask and 1) != 0) borderWidthPx else 0f
        sideWidths[2] = if ((borderSidesMask and 2) != 0) borderWidthPx else 0f
        sideWidths[3] = if ((borderSidesMask and 4) != 0) borderWidthPx else 0f
        val bgAlpha = (bgArgb ushr 24) and 0xFF
        val borderAlpha = (borderArgb ushr 24) and 0xFF
        hasBg = bgAlpha != 0
        hasBorder = borderWidthPx > 0f && borderAlpha != 0 && borderStyleKind != 3
        this.bgArgb = bgArgb
        if (hasBg) {
            val paint = fill ?: Paint(Paint.ANTI_ALIAS_FLAG).also { fill = it }
            paint.color = bgArgb
        }
        radii[0] = rTL; radii[1] = rTL
        radii[2] = rTR; radii[3] = rTR
        radii[4] = rBR; radii[5] = rBR
        radii[6] = rBL; radii[7] = rBL
        hasAnyRadius = rTL > 0f || rTR > 0f || rBR > 0f || rBL > 0f
        hasUniformRadius = rTL == rTR && rTR == rBR && rBR == rBL
        uniformRadiusPx = rTL
        this.borderWidthPx = borderWidthPx
        if (hasBorder) {
            val paint = stroke ?: Paint(Paint.ANTI_ALIAS_FLAG).also {
                it.style = Paint.Style.STROKE
                stroke = it
            }
            paint.color = borderArgb
            paint.strokeWidth = borderWidthPx
            paint.pathEffect = when (borderStyleKind) {
                1 -> DashPathEffect(floatArrayOf(max(2f, borderWidthPx * 3f), max(2f, borderWidthPx * 2f)), 0f)
                2 -> DashPathEffect(floatArrayOf(max(1f, borderWidthPx), max(2f, borderWidthPx * 1.5f)), 0f)
                else -> null
            }
        }
        this.overflowClip = overflowClip
    }

    fun applyGradient(
        angleDeg: Float,
        stopCount: Int,
        c0: Int,
        c1: Int,
        c2: Int,
        c3: Int,
        s0: Float,
        s1: Float,
        s2: Float,
        s3: Float,
    ): Boolean {
        val clampedCount = stopCount.coerceIn(0, 4)
        val changed = gradStopCount != clampedCount ||
            gradAngleDeg != angleDeg ||
            gradColors[0] != c0 || gradColors[1] != c1 || gradColors[2] != c2 || gradColors[3] != c3 ||
            gradStops[0] != s0 || gradStops[1] != s1 || gradStops[2] != s2 || gradStops[3] != s3
        if (!changed) return false
        gradStopCount = clampedCount
        gradAngleDeg = angleDeg
        gradColors[0] = c0; gradColors[1] = c1; gradColors[2] = c2; gradColors[3] = c3
        gradStops[0] = s0; gradStops[1] = s1; gradStops[2] = s2; gradStops[3] = s3
        gradDirty = true
        if (gradStopCount < 2) gradient?.shader = null
        return true
    }

    fun invalidateGradient() {
        if (gradStopCount >= 2) gradDirty = true
    }

    fun fillClampedRadii(w: Float, h: Float, inset: Float = 0f): FloatArray {
        val maxR = max(0f, min(w, h) * 0.5f - inset)
        for (i in 0 until 8) {
            clampedRadii[i] = max(0f, min(radii[i] - inset, maxR))
        }
        return clampedRadii
    }

    fun clipToBounds(canvas: Canvas, left: Float, top: Float, right: Float, bottom: Float, radiusInset: Float = 0f) {
        val w = right - left
        val h = bottom - top
        if (w <= 0f || h <= 0f) return
        if (hasAnyRadius) {
            clipPath.rewind()
            rect.set(left, top, right, bottom)
            clipPath.addRoundRect(rect, fillClampedRadii(w, h, radiusInset), Path.Direction.CW)
            canvas.clipPath(clipPath)
        } else {
            canvas.clipRect(left, top, right, bottom)
        }
    }

    fun applyShadow(
        colorArgb: Int,
        offsetXPx: Float,
        offsetYPx: Float,
        radiusPx: Float,
        opacity: Float,
    ): Boolean {
        if (shadowColorArgb == colorArgb &&
            shadowOffsetXPx == offsetXPx &&
            shadowOffsetYPx == offsetYPx &&
            shadowRadiusPx == radiusPx &&
            shadowOpacity == opacity
        ) {
            return false
        }
        shadowColorArgb = colorArgb
        shadowOffsetXPx = offsetXPx
        shadowOffsetYPx = offsetYPx
        shadowRadiusPx = radiusPx
        shadowOpacity = opacity

        val rawAlpha = (colorArgb ushr 24) and 0xFF
        val effAlpha = when {
            rawAlpha == 0 -> 0
            rawAlpha == 255 -> (opacity.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(0, 255)
            abs(rawAlpha / 255f - opacity) < 0.015f -> rawAlpha
            else -> (rawAlpha * opacity.coerceIn(0f, 1f)).roundToInt().coerceIn(0, 255)
        }
        hasShadow = effAlpha > 0 && (radiusPx > 0f || offsetXPx != 0f || offsetYPx != 0f)
        if (hasShadow) {
            val shadowPaint = shadow ?: Paint(Paint.ANTI_ALIAS_FLAG).also { shadow = it }
            shadowPaint.color = (effAlpha shl 24) or (colorArgb and 0x00FFFFFF)
            shadowPaint.maskFilter = if (radiusPx > 0f) {
                BlurMaskFilter(max(0.5f, radiusPx * 0.5f), BlurMaskFilter.Blur.NORMAL)
            } else {
                null
            }
        } else {
            shadow?.maskFilter = null
        }
        return true
    }

    fun drawShadow(canvas: Canvas, w: Float, h: Float) {
        if (!hasShadow || w <= 0f || h <= 0f) return
        val save = canvas.save()
        if (Build.VERSION.SDK_INT >= 26) {
            if (hasAnyRadius) {
                val shadowPath = clipPath
                shadowPath.rewind()
                rect.set(0f, 0f, w, h)
                shadowPath.addRoundRect(rect, fillClampedRadii(w, h), Path.Direction.CW)
                canvas.clipOutPath(shadowPath)
            } else {
                canvas.clipOutRect(0f, 0f, w, h)
            }
        }
        canvas.translate(shadowOffsetXPx, shadowOffsetYPx)
        drawFill(canvas, w, h, checkNotNull(shadow))
        canvas.restoreToCount(save)
    }

    fun drawBackground(canvas: Canvas, w: Float, h: Float) {
        if (w <= 0f || h <= 0f) return
        if (paddingBoxClip) {
            drawPaddingBoxBackground(canvas, w, h)
            return
        }
        if (gradStopCount >= 2) {
            drawFill(canvas, w, h, gradientPaint(w, h))
        } else if (hasBg) {
            drawFill(canvas, w, h, checkNotNull(fill))
        }
    }

    /** Each side's border width, px (after `applyVisual`, which sets them all to the widest). */
    fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        sideWidths[0] = left; sideWidths[1] = top; sideWidths[2] = right; sideWidths[3] = bottom
    }

    fun drawBorder(canvas: Canvas, w: Float, h: Float) {
        if (!hasBorder || w <= 0f || h <= 0f) return
        val borderPaint = checkNotNull(stroke)
        if (borderIsRing || (solidBorder && hasUnequalSides)) {
            val ringPaint = ring ?: Paint(Paint.ANTI_ALIAS_FLAG).also { ring = it }
            ringPaint.color = borderPaint.color
            val ringPath = ringShape ?: Path().also { ringShape = it }
            ringPath.rewind()
            ringPath.fillType = Path.FillType.EVEN_ODD
            if (borderIsRing) {
                val bw = borderWidthPx
                val innerRadii = fillClampedRadii(w, h).copyOf()
                val outerRadii = FloatArray(8) { i ->
                    val r = innerRadii[i]
                    if (r > 0f) r + bw else 0f
                }
                rect.set(-bw, -bw, w + bw, h + bw)
                ringPath.addRoundRect(rect, outerRadii, Path.Direction.CW)
                rect.set(0f, 0f, w, h)
                ringPath.addRoundRect(rect, innerRadii, Path.Direction.CW)
            } else {
                // The border box less the padding box (CSS Backgrounds 3 §4.2), filled.
                val ins = sideWidths
                rect.set(0f, 0f, w, h)
                ringPath.addRoundRect(rect, fillClampedRadii(w, h), Path.Direction.CW)
                rect.set(ins[0], ins[1], w - ins[2], h - ins[3])
                if (rect.width() > 0f && rect.height() > 0f) ringPath.addRoundRect(rect, paddingBoxRadii(w, h), Path.Direction.CW)
            }
            canvas.drawPath(ringPath, ringPaint)
            return
        }
        val half = borderWidthPx * 0.5f
        if (borderSidesMask == 0x0F) {
            rect.set(half, half, w - half, h - half)
            if (hasAnyRadius) {
                if (hasUniformRadius) {
                    val r = max(0f, min(uniformRadiusPx, min(w, h) * 0.5f) - half)
                    canvas.drawRoundRect(rect, r, r, borderPaint)
                } else {
                    clipPath.rewind()
                    clipPath.addRoundRect(rect, fillClampedRadii(w, h, half), Path.Direction.CW)
                    canvas.drawPath(clipPath, borderPaint)
                }
            } else {
                canvas.drawRect(rect, borderPaint)
            }
        } else {
            if ((borderSidesMask and 1) != 0) canvas.drawLine(0f, half, w, half, borderPaint)
            if ((borderSidesMask and 2) != 0) canvas.drawLine(w - half, 0f, w - half, h, borderPaint)
            if ((borderSidesMask and 4) != 0) canvas.drawLine(0f, h - half, w, h - half, borderPaint)
            if ((borderSidesMask and 8) != 0) canvas.drawLine(half, 0f, half, h, borderPaint)
        }
    }

    /** The insets of the padding box from the border box (left, top, right, bottom): each side's border width. */
    fun paddingBoxInsets(): FloatArray = sideWidths.copyOf()

    /** Overflow clips descendants inside the border. A spread ring sits outside this box. */
    fun clipChildren(canvas: Canvas, x: Float, y: Float, w: Float, h: Float) {
        if (borderIsRing || borderWidthPx <= 0f) {
            clipToBounds(canvas, x, y, x + w, y + h)
            return
        }
        rect.set(x + sideWidths[0], y + sideWidths[1], x + w - sideWidths[2], y + h - sideWidths[3])
        if (!hasAnyRadius || rect.isEmpty) {
            canvas.clipRect(rect)
            return
        }
        clipPath.rewind()
        clipPath.addRoundRect(rect, paddingBoxRadii(w, h), Path.Direction.CW)
        canvas.clipPath(clipPath)
    }

    /**
     * Inner radii (x, y per corner, as [radii]) of the padding box: each clamped outer radius less
     * the adjacent border (horizontal less the left / right border, vertical less the top /
     * bottom one), at least 0 (CSS Backgrounds 3 §5.2).
     */
    fun paddingBoxRadii(w: Float, h: Float): FloatArray {
        val outer = fillClampedRadii(w, h).copyOf()
        val (l, t, r, b) = paddingBoxInsets().let { listOf(it[0], it[1], it[2], it[3]) }
        val inner = FloatArray(8)
        inner[0] = max(0f, outer[0] - l); inner[1] = max(0f, outer[1] - t) // top-left
        inner[2] = max(0f, outer[2] - r); inner[3] = max(0f, outer[3] - t) // top-right
        inner[4] = max(0f, outer[4] - r); inner[5] = max(0f, outer[5] - b) // bottom-right
        inner[6] = max(0f, outer[6] - l); inner[7] = max(0f, outer[7] - b) // bottom-left
        return inner
    }

    /** `background-clip: padding-box`: the color or gradient fills the padding box only. */
    private fun drawPaddingBoxBackground(canvas: Canvas, w: Float, h: Float) {
        val ins = paddingBoxInsets()
        val iw = w - ins[0] - ins[2]
        val ih = h - ins[1] - ins[3]
        if (iw <= 0f || ih <= 0f) return
        val paint = when {
            gradStopCount >= 2 -> gradientPaint(iw, ih)
            hasBg -> checkNotNull(fill)
            else -> return
        }
        val inner = paddingBoxRadii(w, h)
        canvas.save()
        canvas.translate(ins[0], ins[1])
        if (inner.any { it > 0f }) {
            clipPath.rewind()
            rect.set(0f, 0f, iw, ih)
            clipPath.addRoundRect(rect, inner, Path.Direction.CW)
            canvas.drawPath(clipPath, paint)
        } else {
            canvas.drawRect(0f, 0f, iw, ih, paint)
        }
        canvas.restore()
    }

    private fun gradientPaint(w: Float, h: Float): Paint {
        val gradPaint = gradient ?: Paint(Paint.ANTI_ALIAS_FLAG).also { gradient = it }
        if (!gradDirty && gradShaderW == w && gradShaderH == h && gradPaint.shader != null) return gradPaint
        val rad = Math.toRadians(gradAngleDeg.toDouble())
        val dx = sin(rad).toFloat()
        val dy = -cos(rad).toFloat()
        val halfLen = (abs(w * dx) + abs(h * dy)) * 0.5f
        val cx = w * 0.5f
        val cy = h * 0.5f
        val colors = IntArray(gradStopCount) { gradColors[it] }
        val positions = FloatArray(gradStopCount) { gradStops[it].coerceIn(0f, 1f) }
        gradPaint.shader = LinearGradient(
            cx - dx * halfLen, cy - dy * halfLen,
            cx + dx * halfLen, cy + dy * halfLen,
            colors, positions, Shader.TileMode.CLAMP,
        )
        gradShaderW = w
        gradShaderH = h
        gradDirty = false
        return gradPaint
    }

    private fun drawFill(canvas: Canvas, w: Float, h: Float, paint: Paint) {
        if (hasAnyRadius) {
            rect.set(0f, 0f, w, h)
            if (hasUniformRadius) {
                val half = min(w, h) * 0.5f
                val r = min(uniformRadiusPx, half)
                if (abs(w - h) <= 0.5f && uniformRadiusPx >= half - 0.5f) {
                    canvas.drawCircle(w * 0.5f, h * 0.5f, r, paint)
                } else {
                    canvas.drawRoundRect(rect, r, r, paint)
                }
            } else {
                clipPath.rewind()
                clipPath.addRoundRect(rect, fillClampedRadii(w, h), Path.Direction.CW)
                canvas.drawPath(clipPath, paint)
            }
        } else {
            canvas.drawRect(0f, 0f, w, h, paint)
        }
    }
}

/** Shared CSS `background-image` loader and drawer for `BakeView` and `BakeText`. */
internal class BakeBackgroundImageDrawer {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val matrix = Matrix()
    private var url: String = ""
    private var sizeMode: Int = 0
    private var repeatMode: Int = 0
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
    private var bitmap: Bitmap? = null
    private var naturalWDp: Float = 0f
    private var naturalHDp: Float = 0f

    val hasBitmap: Boolean get() = bitmap != null

    fun apply(
        hostView: View,
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean,
        heightAuto: Boolean,
        widthPct: Float,
        widthPx: Float,
        heightPct: Float,
        heightPx: Float,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        bundleAssetPrefix: String?,
        bundleDir: File?,
        onUpdated: () -> Unit,
    ) {
        val urlChanged = this.url != url
        this.url = url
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
        if (url.isEmpty()) {
            bitmap = null
            naturalWDp = 0f
            naturalHDp = 0f
            onUpdated()
            return
        }
        if (!urlChanged && bitmap != null) {
            onUpdated()
            return
        }
        val cacheKey = "${bundleAssetPrefix.orEmpty()}|${bundleDir?.absolutePath.orEmpty()}|$url"
        val cached = BakeImageLoader.bitmapCache.get(cacheKey)
        if (cached != null) {
            bitmap = cached
            val nat = BakeImageLoader.naturalSizeCache[cacheKey]
            naturalWDp = nat?.first ?: cached.width.toFloat()
            naturalHDp = nat?.second ?: cached.height.toFloat()
            onUpdated()
            return
        }
        val density = hostView.resources.displayMetrics.density
        val targetW = hostView.width
        val targetH = hostView.height
        if (url.startsWith("http://") || url.startsWith("https://")) {
            BakeImageLoader.pool.execute {
                try {
                    val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15_000
                        readTimeout = 15_000
                        instanceFollowRedirects = true
                    }
                    val bytes = conn.inputStream.use { it.readBytes() }
                    conn.disconnect()
                    val decoded = BakeImageLoader.decodeBytes(bytes, url, targetW, targetH, density, decodeAnimated = false)
                    val bmp = decoded?.bitmap
                    if (decoded != null && bmp != null) {
                        BakeImageLoader.bitmapCache.put(cacheKey, bmp)
                        BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
                        BakeImageLoader.mainHandler.post {
                            if (this.url == url) {
                                bitmap = bmp
                                naturalWDp = decoded.naturalWidthDp
                                naturalHDp = decoded.naturalHeightDp
                                onUpdated()
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }
            return
        }
        val decoded = BakeImageLoader.decodeLocal(hostView.context, url, bundleAssetPrefix, bundleDir, targetW, targetH, density, decodeAnimated = false)
        val bmp = decoded?.bitmap
        if (decoded != null && bmp != null) {
            BakeImageLoader.bitmapCache.put(cacheKey, bmp)
            BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
            bitmap = bmp
            naturalWDp = decoded.naturalWidthDp
            naturalHDp = decoded.naturalHeightDp
        } else {
            bitmap = null
        }
        onUpdated()
    }

    fun draw(canvas: Canvas, box: BakeBoxVisual, w: Float, h: Float, density: Float) {
        val bmp = bitmap ?: return
        if (bmp.width <= 0 || bmp.height <= 0 || w <= 0f || h <= 0f) return
        val save = canvas.save()
        box.clipToBounds(canvas, 0f, 0f, w, h)

        // CSS Backgrounds 3 §3.8: default `background-origin` is `padding-box` (inset by border
        // widths), while `background-clip` defaults to `border-box`.
        val ins = if (box.borderIsRing) FloatArray(4) else box.paddingBoxInsets()
        val padL = ins[0]
        val padT = ins[1]
        val pw = max(0f, w - ins[0] - ins[2])
        val ph = max(0f, h - ins[1] - ins[3])
        if (pw <= 0f || ph <= 0f) {
            canvas.restoreToCount(save)
            return
        }

        val natW = max(1f, (if (naturalWDp > 0f) naturalWDp else bmp.width.toFloat()) * density)
        val natH = max(1f, (if (naturalHDp > 0f) naturalHDp else bmp.height.toFloat()) * density)
        val drawW: Float
        val drawH: Float
        when (sizeMode) {
            1 -> { // cover
                val s = max(pw / natW, ph / natH)
                drawW = natW * s
                drawH = natH * s
            }
            2 -> { // contain
                val s = min(pw / natW, ph / natH)
                drawW = natW * s
                drawH = natH * s
            }
            else -> {
                val tw = if (!widthAuto) pw * widthPct + widthPx * density else -1f
                val th = if (!heightAuto) ph * heightPct + heightPx * density else -1f
                when {
                    tw >= 0f && th >= 0f -> {
                        drawW = tw
                        drawH = th
                    }
                    tw >= 0f -> {
                        drawW = tw
                        drawH = tw * (natH / natW)
                    }
                    th >= 0f -> {
                        drawW = th * (natW / natH)
                        drawH = th
                    }
                    else -> {
                        drawW = natW
                        drawH = natH
                    }
                }
            }
        }
        if (drawW >= 0.5f && drawH >= 0.5f) {
            val sx = drawW / bmp.width.toFloat()
            val sy = drawH / bmp.height.toFloat()
            val originX = padL + (pw - drawW) * posXPct + posXPx * density
            val originY = padT + (ph - drawH) * posYPct + posYPx * density
            val repX = (repeatMode and 1) != 0
            val repY = (repeatMode and 2) != 0
            val colStart = if (repX) floor((-originX) / drawW).toInt() else 0
            val colEnd = if (repX) floor((w - 0.001f - originX) / drawW).toInt() else 0
            val rowStart = if (repY) floor((-originY) / drawH).toInt() else 0
            val rowEnd = if (repY) floor((h - 0.001f - originY) / drawH).toInt() else 0
            for (r in rowStart..rowEnd) {
                for (c in colStart..colEnd) {
                    matrix.setScale(sx, sy)
                    matrix.postTranslate(originX + c * drawW, originY + r * drawH)
                    canvas.drawBitmap(bmp, matrix, paint)
                }
            }
        }
        canvas.restoreToCount(save)
    }
}

internal object BakeSvgPath {
    fun parse(d: String): Path {
        val p = Path()
        p.fillType = Path.FillType.WINDING
        val t = Tokens(d)
        var cmd = ' '
        var x = 0f; var y = 0f; var sx = 0f; var sy = 0f
        var cx = 0f; var cy = 0f
        var prev = ' '
        while (true) {
            t.skip()
            if (t.done()) break
            if (t.peekCommand()) cmd = t.command()
            else if (cmd == ' ') throw IllegalArgumentException("path starts without a command")
            val rel = cmd.isLowerCase()
            val ox = if (rel) x else 0f
            val oy = if (rel) y else 0f
            when (cmd.uppercaseChar()) {
                'M' -> {
                    x = ox + t.num(); y = oy + t.num(); p.moveTo(x, y); sx = x; sy = y
                    cmd = if (rel) 'l' else 'L'
                }
                'L' -> { x = ox + t.num(); y = oy + t.num(); p.lineTo(x, y) }
                'H' -> { x = ox + t.num(); p.lineTo(x, y) }
                'V' -> { y = oy + t.num(); p.lineTo(x, y) }
                'C' -> {
                    val x1 = ox + t.num(); val y1 = oy + t.num(); val x2 = ox + t.num(); val y2 = oy + t.num()
                    x = ox + t.num(); y = oy + t.num(); p.cubicTo(x1, y1, x2, y2, x, y); cx = x2; cy = y2
                }
                'S' -> {
                    val smooth = prev.uppercaseChar() == 'C' || prev.uppercaseChar() == 'S'
                    val x1 = if (smooth) 2 * x - cx else x; val y1 = if (smooth) 2 * y - cy else y
                    val x2 = ox + t.num(); val y2 = oy + t.num()
                    x = ox + t.num(); y = oy + t.num(); p.cubicTo(x1, y1, x2, y2, x, y); cx = x2; cy = y2
                }
                'Q' -> {
                    val x1 = ox + t.num(); val y1 = oy + t.num()
                    x = ox + t.num(); y = oy + t.num(); p.quadTo(x1, y1, x, y); cx = x1; cy = y1
                }
                'T' -> {
                    val smooth = prev.uppercaseChar() == 'Q' || prev.uppercaseChar() == 'T'
                    val x1 = if (smooth) 2 * x - cx else x; val y1 = if (smooth) 2 * y - cy else y
                    x = ox + t.num(); y = oy + t.num(); p.quadTo(x1, y1, x, y); cx = x1; cy = y1
                }
                'A' -> {
                    val rx = t.num(); val ry = t.num(); val rot = t.num(); val large = t.flag(); val sweep = t.flag()
                    val ex = ox + t.num(); val ey = oy + t.num()
                    arc(p, x, y, ex, ey, rx, ry, rot, large, sweep)
                    x = ex; y = ey
                }
                'Z' -> { p.close(); x = sx; y = sy }
                else -> throw IllegalArgumentException("unknown path command $cmd")
            }
            prev = cmd
        }
        return p
    }

    private fun arc(
        p: Path,
        x0: Float, y0: Float, x1: Float, y1: Float,
        rxIn: Float, ryIn: Float, angle: Float, large: Boolean, sweep: Boolean,
    ) {
        if (x0 == x1 && y0 == y1) return
        var rx = abs(rxIn).toDouble(); var ry = abs(ryIn).toDouble()
        if (rx == 0.0 || ry == 0.0) { p.lineTo(x1, y1); return }
        val phi = Math.toRadians(angle.toDouble())
        val cosP = cos(phi); val sinP = sin(phi)
        val dx = (x0 - x1) / 2.0; val dy = (y0 - y1) / 2.0
        val x1p = cosP * dx + sinP * dy; val y1p = -sinP * dx + cosP * dy
        val lambda = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry)
        if (lambda > 1) { rx *= sqrt(lambda); ry *= sqrt(lambda) }
        val num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
        val den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
        var coef = sqrt(max(0.0, num / den))
        if (large == sweep) coef = -coef
        val cxp = coef * rx * y1p / ry; val cyp = -coef * ry * x1p / rx
        val cx = cosP * cxp - sinP * cyp + (x0 + x1) / 2.0
        val cy = sinP * cxp + cosP * cyp + (y0 + y1) / 2.0
        fun ang(ux: Double, uy: Double, vx: Double, vy: Double) = atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        val t1 = ang(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry)
        var dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
        if (!sweep && dt > 0) dt -= 2 * Math.PI else if (sweep && dt < 0) dt += 2 * Math.PI
        val n = ceil(abs(dt) / (Math.PI / 2)).toInt().coerceAtLeast(1)
        val step = dt / n
        val k = 4.0 / 3.0 * tan(step / 4)
        var a = t1
        for (i in 0 until n) {
            val b = a + step
            val (cA, sA) = cos(a) to sin(a)
            val (cB, sB) = cos(b) to sin(b)
            fun px(ux: Double, uy: Double) = (cx + rx * ux * cosP - ry * uy * sinP).toFloat()
            fun py(ux: Double, uy: Double) = (cy + rx * ux * sinP + ry * uy * cosP).toFloat()
            p.cubicTo(
                px(cA - k * sA, sA + k * cA), py(cA - k * sA, sA + k * cA),
                px(cB + k * sB, sB - k * cB), py(cB + k * sB, sB - k * cB),
                px(cB, sB), py(cB, sB),
            )
            a = b
        }
    }

    private class Tokens(val s: String) {
        var i = 0
        fun done() = i >= s.length
        fun skip() { while (i < s.length && (s[i].isWhitespace() || s[i] == ',')) i++ }
        fun peekCommand(): Boolean { skip(); return i < s.length && s[i].isLetter() && s[i] != 'e' && s[i] != 'E' }
        fun command(): Char = s[i++]
        fun flag(): Boolean { skip(); val c = s[i++]; return c == '1' }
        fun num(): Float {
            skip()
            val start = i
            if (i < s.length && (s[i] == '-' || s[i] == '+')) i++
            var dot = false
            while (i < s.length) {
                val c = s[i]
                if (c.isDigit()) i++
                else if (c == '.' && !dot) { dot = true; i++ }
                else if ((c == 'e' || c == 'E') && i + 1 < s.length) { i++; if (s[i] == '-' || s[i] == '+') i++ }
                else break
            }
            if (start == i) throw IllegalArgumentException("number expected at $i in path")
            return s.substring(start, i).toFloat()
        }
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

internal fun parseHeaderCssColorOrNull(raw: String?): Int? {
    if (raw.isNullOrBlank()) return null
    val s = raw.trim()
    return try {
        Color.parseColor(s)
    } catch (_: Throwable) {
        null
    }
}

internal fun buildHeaderActionView(
    ctx: Context,
    item: JSONObject,
    tint: Int,
    density: Float,
    onItem: (String) -> Unit,
): View {
    val id = item.optString("id", "")
    val title = item.optString("title", item.optString("label", ""))
    val systemImage = item.optString("systemImage", item.optString("icon", ""))
    val badge = item.optString("badge", "")
    val disabled = item.optBoolean("disabled", false)
    val itemColor = parseHeaderCssColorOrNull(item.optString("tintColor", "")) ?: tint
    val effectiveTint = if (disabled) (itemColor and 0x00FFFFFF) or (0x61 shl 24) else itemColor
    val dPath = HeaderIcons.paths[systemImage]

    val container = FrameLayout(ctx).apply {
        val sizePx = (44 * density).roundToInt()
        minimumWidth = sizePx
        minimumHeight = sizePx
        isEnabled = !disabled
    }
    val label = title.ifEmpty { id.ifEmpty { systemImage } }
    val button: View = if (dPath != null) {
        ImageButton(ctx).apply {
            setImageDrawable(BakePathIcon(dPath, effectiveTint, density))
            contentDescription = label
            setBackgroundColor(Color.TRANSPARENT)
            setPadding((10 * density).roundToInt(), (10 * density).roundToInt(), (10 * density).roundToInt(), (10 * density).roundToInt())
            val tv = TypedValue()
            if (ctx.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true) && tv.resourceId != 0) {
                foreground = ctx.getDrawable(tv.resourceId)
            }
        }
    } else {
        android.widget.Button(ctx, null, 0).apply {
            text = label
            setTextColor(effectiveTint)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = BakeTypefaceCache.get(500)
            gravity = Gravity.CENTER
            maxLines = 1
            setPadding((12 * density).roundToInt(), (8 * density).roundToInt(), (12 * density).roundToInt(), (8 * density).roundToInt())
            val tv = TypedValue()
            if (ctx.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true) && tv.resourceId != 0) {
                background = ctx.getDrawable(tv.resourceId)
            }
        }
    }
    button.isEnabled = !disabled
    if (!disabled) {
        button.setOnClickListener { onItem(id) }
    }
    container.addView(
        button,
        FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER),
    )

    if (badge.isNotEmpty() && badge != "null") {
        container.addView(
            TextView(ctx).apply {
                text = badge
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                typeface = BakeTypefaceCache.get(700)
                gravity = Gravity.CENTER
                minWidth = (16 * density).roundToInt()
                setPadding((4 * density).roundToInt(), 0, (4 * density).roundToInt(), 0)
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#FF3B30"))
                    cornerRadius = 999f * density
                }
            },
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, (16 * density).roundToInt(), Gravity.TOP or Gravity.END).apply {
                topMargin = (4 * density).roundToInt()
                marginEnd = (4 * density).roundToInt()
            },
        )
    }
    return container
}

/**
 * Mirrors `<Header>` into the host Activity's ActionBar / Toolbar
 * so brownfield pushed screens never show duplicate bars.
 */
internal class BakeHostHeaderBar private constructor(
    private val bar: Bar,
    private val onItem: (String) -> Unit,
) {
    internal interface Bar {
        val context: Context
        var title: CharSequence?
        var subtitle: CharSequence?
        fun setActions(v: View?)
        fun setShown(shown: Boolean)
    }

    private val hostTitle = bar.title
    private val hostSubtitle = bar.subtitle
    private var lastApplied = false
    private var hid = false
    private var lastTitle: String? = null
    private var lastSubtitle: String? = null
    private var lastItemsKey: String? = null
    private var lastShown: Boolean = true

    fun apply(
        present: Boolean,
        hidden: Boolean,
        transparent: Boolean,
        titleText: String,
        subtitleText: String?,
        tintColorStr: String?,
        leftItems: JSONArray?,
        rightItems: JSONArray?,
    ) {
        val showHostBar = present && !hidden && !transparent
        val needHide = present && (hidden || transparent)
        if (!lastApplied || needHide != hid) {
            bar.setShown(!needHide)
            hid = needHide
        }
        val effectiveTitle = titleText.ifEmpty { hostTitle?.toString() ?: "" }
        val effectiveSub = subtitleText?.takeIf { it.isNotEmpty() && it != "null" }
        if (!lastApplied || effectiveTitle != lastTitle) {
            bar.title = effectiveTitle
            lastTitle = effectiveTitle
        }
        if (!lastApplied || effectiveSub != lastSubtitle) {
            bar.subtitle = effectiveSub
            lastSubtitle = effectiveSub
        }
        val itemsKey = "${tintColorStr.orEmpty()}|${leftItems?.toString().orEmpty()}|${rightItems?.toString().orEmpty()}"
        if (!lastApplied || itemsKey != lastItemsKey || showHostBar != lastShown) {
            lastShown = showHostBar
            lastItemsKey = itemsKey
            if (!showHostBar) {
                bar.setActions(null)
            } else {
                bar.setActions(buildActionsRow(tintColorStr, leftItems, rightItems))
            }
        }
        lastApplied = true
    }

    fun restore() {
        if (!lastApplied) return
        bar.title = hostTitle
        bar.subtitle = hostSubtitle
        bar.setActions(null)
        if (hid) bar.setShown(true)
        hid = false
        lastApplied = false
        lastTitle = null
        lastSubtitle = null
        lastItemsKey = null
    }

    private fun buildActionsRow(tintColorStr: String?, leftItems: JSONArray?, rightItems: JSONArray?): View? {
        val leftLen = leftItems?.length() ?: 0
        val rightLen = rightItems?.length() ?: 0
        if (leftLen == 0 && rightLen == 0) return null
        val ctx = bar.context
        val d = ctx.resources.displayMetrics.density
        val tint = parseHeaderCssColorOrNull(tintColorStr) ?: attrColor(ctx, android.R.attr.textColorPrimary)
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        for (i in 0 until leftLen) {
            val item = leftItems?.optJSONObject(i) ?: continue
            row.addView(buildHeaderActionView(ctx, item, tint, d, onItem))
        }
        for (i in 0 until rightLen) {
            val item = rightItems?.optJSONObject(i) ?: continue
            row.addView(buildHeaderActionView(ctx, item, tint, d, onItem))
        }
        return row
    }

    companion object {
        fun find(view: View, toolbar: Toolbar?, onItem: (String) -> Unit): BakeHostHeaderBar? {
            val bar = toolbar?.let { ToolbarBar(it) } ?: activity(view.context)?.let { a ->
                a.actionBar?.takeIf { it.isShowing }?.let { PlatformBar(it) } ?: AppCompatBar.of(a)
            }
            return bar?.let { BakeHostHeaderBar(it, onItem) }
        }

        private fun activity(context: Context?): Activity? {
            var c = context
            while (c is ContextWrapper) {
                if (c is Activity) return c
                c = c.baseContext
            }
            return null
        }

        private fun attrColor(ctx: Context, attr: Int): Int {
            val tv = TypedValue()
            if (!ctx.theme.resolveAttribute(attr, tv, true)) return 0xFF1D1B20.toInt()
            return if (tv.resourceId != 0) ctx.getColorStateList(tv.resourceId).defaultColor else tv.data
        }
    }

    private class PlatformBar(private val ab: ActionBar) : Bar {
        private val showedCustom = ab.displayOptions and ActionBar.DISPLAY_SHOW_CUSTOM != 0
        private val hostCustom: View? = ab.customView
        override val context: Context get() = ab.themedContext
        override var title: CharSequence?
            get() = ab.title
            set(v) { ab.title = v }
        override var subtitle: CharSequence?
            get() = ab.subtitle
            set(v) { ab.subtitle = v }

        override fun setActions(v: View?) {
            if (v == null) {
                ab.customView = hostCustom
                ab.setDisplayShowCustomEnabled(showedCustom)
                return
            }
            ab.setCustomView(
                v,
                ActionBar.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    Gravity.END or Gravity.CENTER_VERTICAL,
                ),
            )
            ab.setDisplayShowCustomEnabled(true)
        }

        override fun setShown(shown: Boolean) {
            if (shown) ab.show() else ab.hide()
        }
    }

    private class ToolbarBar(private val tb: Toolbar) : Bar {
        private var added: View? = null
        override val context: Context get() = tb.context
        override var title: CharSequence?
            get() = tb.title
            set(v) { tb.title = v }
        override var subtitle: CharSequence?
            get() = tb.subtitle
            set(v) { tb.subtitle = v }

        override fun setActions(v: View?) {
            added?.let { tb.removeView(it) }
            added = v
            if (v != null) {
                tb.addView(
                    v,
                    Toolbar.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        Gravity.END or Gravity.CENTER_VERTICAL,
                    ),
                )
            }
        }

        override fun setShown(shown: Boolean) {
            tb.visibility = if (shown) View.VISIBLE else View.GONE
        }
    }

    private class AppCompatBar(private val ab: Any) : Bar {
        private val cls = ab.javaClass
        private fun call(name: String, vararg args: Pair<Class<*>, Any?>): Any? =
            cls.getMethod(name, *args.map { it.first }.toTypedArray()).invoke(ab, *args.map { it.second }.toTypedArray())

        private val showedCustom = ((call("getDisplayOptions") as? Int) ?: 0) and ActionBar.DISPLAY_SHOW_CUSTOM != 0
        private val hostCustom = call("getCustomView") as View?
        override val context: Context get() = call("getThemedContext") as Context
        override var title: CharSequence?
            get() = call("getTitle") as CharSequence?
            set(v) { call("setTitle", CharSequence::class.java to v) }
        override var subtitle: CharSequence?
            get() = call("getSubtitle") as CharSequence?
            set(v) { call("setSubtitle", CharSequence::class.java to v) }

        override fun setActions(v: View?) {
            if (v == null) {
                call("setCustomView", View::class.java to hostCustom)
                call("setDisplayShowCustomEnabled", Boolean::class.javaPrimitiveType!! to showedCustom)
                return
            }
            val lpClass = Class.forName("androidx.appcompat.app.ActionBar\$LayoutParams")
            val lp = lpClass.getConstructor(Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, Int::class.javaPrimitiveType)
                .newInstance(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.END or Gravity.CENTER_VERTICAL)
            call("setCustomView", View::class.java to v, lpClass to lp)
            call("setDisplayShowCustomEnabled", Boolean::class.javaPrimitiveType!! to true)
        }

        override fun setShown(shown: Boolean) {
            call(if (shown) "show" else "hide")
        }

        companion object {
            fun of(a: Activity): AppCompatBar? = runCatching {
                val ab = a.javaClass.getMethod("getSupportActionBar").invoke(a) ?: return null
                if (ab.javaClass.getMethod("isShowing").invoke(ab) != true) return null
                AppCompatBar(ab)
            }.getOrNull()
        }
    }
}
