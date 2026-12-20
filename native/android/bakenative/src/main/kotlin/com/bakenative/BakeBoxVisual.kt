package com.bakenative

import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.View
import java.util.WeakHashMap
import kotlin.math.max
import kotlin.math.min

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
    fun apply(
        bgArgb: Int, rTL: Float, rTR: Float, rBR: Float, rBL: Float,
        borderWidthPx: Float, borderArgb: Int, borderStyle: Int,
    ): Boolean {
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
    private val endpoints = FloatArray(4)
    private var resolved = false
    private val colors = IntArray(4)
    private var splitBorder = false
    private val borderFlags = BoxVisualFlags()
    private var dashKind = -1
    private var dashWidth = 0f

    fun applyResolved(v: com.bakenative.batch.DecodedVisual, density: Float) {
        resolved = v.resolved
        splitBorder = false
        if (!resolved) return
        if (hasBorder && solidBorder && !borderIsRing) {
            colors[0] = v.borderColors.first
            colors[1] = v.borderColors.second
            colors[2] = v.borderColors.third
            colors[3] = v.borderColors.fourth
            splitBorder = colors.any { it != colors[0] }
        }
        radii[1] = v.radiusY.first * density
        radii[3] = v.radiusY.second * density
        radii[5] = v.radiusY.third * density
        radii[7] = v.radiusY.fourth * density
        hasAnyRadius = radii.any { it > 0f }
        hasUniformRadius = radii.all { it == radii[0] }
        if (v.gradient.stopCount < 2) return
        val e = v.endpoints
        endpoints[0] = e.first * density
        endpoints[1] = e.second * density
        endpoints[2] = e.third * density
        endpoints[3] = e.fourth * density
        gradDirty = true
    }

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
    val hasUnequalSides: Boolean get() = hasUnequalBorderSides(sideWidths)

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
        bgArgb: Int, rTL: Float, rTR: Float, rBR: Float, rBL: Float,
        borderWidthPx: Float, borderArgb: Int, borderStyle: Int, overflowClip: Boolean,
    ) {
        val flags = decodeBorderStyleFlags(borderStyle, borderWidthPx, borderFlags)
        borderSidesMask = flags.borderSidesMask
        borderIsRing = flags.borderIsRing
        paddingBoxClip = flags.paddingBoxClip
        solidBorder = flags.solidBorder
        // Every side in the mask as wide as the widest; `applyBorderWidths` follows when they differ.
        sideWidths[0] = flags.leftWidth
        sideWidths[1] = flags.topWidth
        sideWidths[2] = flags.rightWidth
        sideWidths[3] = flags.bottomWidth
        val bgAlpha = (bgArgb ushr 24) and 0xFF
        val borderAlpha = (borderArgb ushr 24) and 0xFF
        hasBg = bgAlpha != 0
        hasBorder = borderWidthPx > 0f && borderAlpha != 0 && flags.borderStyleKind != 3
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
            if (dashKind != flags.borderStyleKind || dashWidth != borderWidthPx) {
                dashKind = flags.borderStyleKind
                dashWidth = borderWidthPx
                paint.pathEffect = computeBorderDashIntervals(dashKind, dashWidth)?.let { DashPathEffect(it, 0f) }
            }
        }
        this.overflowClip = overflowClip
    }

    fun applyGradient(
        angleDeg: Float, stopCount: Int,
        c0: Int, c1: Int, c2: Int, c3: Int,
        s0: Float, s1: Float, s2: Float, s3: Float,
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

    fun fillClampedRadii(w: Float, h: Float, inset: Float = 0f): FloatArray =
        if (resolved) {
            for (i in radii.indices) clampedRadii[i] = max(0f, radii[i] - inset)
            clampedRadii
        } else computeClampedRadii(radii, w, h, inset, clampedRadii)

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

    fun applyShadow(colorArgb: Int, offsetXPx: Float, offsetYPx: Float, radiusPx: Float, opacity: Float): Boolean {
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

        val spec = computeShadowSpec(colorArgb, offsetXPx, offsetYPx, radiusPx, opacity)
        hasShadow = spec.active
        if (spec.active) {
            val shadowPaint = shadow ?: Paint(Paint.ANTI_ALIAS_FLAG).also { shadow = it }
            shadowPaint.color = spec.effectiveColorArgb
            shadowPaint.maskFilter = if (spec.blurSigmaPx > 0f) {
                BlurMaskFilter(spec.blurSigmaPx, BlurMaskFilter.Blur.NORMAL)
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
        if (borderIsRing || splitBorder || (solidBorder && hasUnequalSides)) {
            val ringPaint = ring ?: Paint(Paint.ANTI_ALIAS_FLAG).also { ring = it }
            ringPaint.color = borderPaint.color
            val ringPath = ringShape ?: Path().also { ringShape = it }
            ringPath.rewind()
            ringPath.fillType = Path.FillType.EVEN_ODD
            if (borderIsRing) {
                val bw = borderWidthPx
                val innerRadii = fillClampedRadii(w, h).copyOf()
                val outerRadii = computeRingOuterRadii(innerRadii, bw)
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
            if (splitBorder) {
                val (l, t, r, b) = sideWidths
                val save = canvas.save()
                canvas.clipPath(ringPath)
                for (side in 0..3) {
                    ringPaint.color = colors[side]
                    clipPath.rewind()
                    when (side) {
                        0 -> { clipPath.moveTo(0f,0f); clipPath.lineTo(w,0f); clipPath.lineTo(w-r,t); clipPath.lineTo(l,t) }
                        1 -> { clipPath.moveTo(w,0f); clipPath.lineTo(w,h); clipPath.lineTo(w-r,h-b); clipPath.lineTo(w-r,t) }
                        2 -> { clipPath.moveTo(w,h); clipPath.lineTo(0f,h); clipPath.lineTo(l,h-b); clipPath.lineTo(w-r,h-b) }
                        3 -> { clipPath.moveTo(0f,h); clipPath.lineTo(0f,0f); clipPath.lineTo(l,t); clipPath.lineTo(l,h-b) }
                    }
                    clipPath.close()
                    canvas.drawPath(clipPath, ringPaint)
                }
                canvas.restoreToCount(save)
            } else canvas.drawPath(ringPath, ringPaint)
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

    /** Inner radii (x, y per corner, as [radii]) of the padding box (CSS Backgrounds 3 §5.2). */
    fun paddingBoxRadii(w: Float, h: Float): FloatArray = computePaddingBoxRadii(radii, w, h, sideWidths, resolved)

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
        if (!resolved) {
            val e = computeLinearGradientEndpoints(gradAngleDeg, w, h)
            endpoints[0] = e.x0
            endpoints[1] = e.y0
            endpoints[2] = e.x1
            endpoints[3] = e.y1
        }
        val colors = IntArray(gradStopCount) { gradColors[it] }
        val positions = FloatArray(gradStopCount) { gradStops[it].coerceIn(0f, 1f) }
        gradPaint.shader = LinearGradient(
            endpoints[0], endpoints[1], endpoints[2], endpoints[3],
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
                val r = min(uniformRadiusPx, min(w, h) * 0.5f)
                if (isCircleFill(w, h, uniformRadiusPx)) {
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
