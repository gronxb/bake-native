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
    val contour = FloatArray(8)
    /**
     * How far the line between two sides goes beyond the padding box, x and y for each corner, px (`BORDER_JOINS`).
     * Made by the first drawn border that has any: null is 0 everywhere.
     */
    private var joins: FloatArray? = null
    private val strokeRadii = FloatArray(8)
    private var backgroundInsetPx = 0f
    private val endpoints = FloatArray(4)
    internal val colors = IntArray(4)
    internal var splitBorder = false
        private set
    internal var unequal = false
        private set

    fun applyResolved(v: com.bakenative.batch.DecodedPaint, density: Float) {
        unequal = v.unequal
        splitBorder = false
        for (i in contour.indices) {
            contour[i] = v.contour[i] * density
            setJoin(i, v.joins[i] * density)
        }
        val path = v.stroke
        strokeRadii[0] = path.first * density; strokeRadii[1] = strokeRadii[0]
        strokeRadii[2] = path.second * density; strokeRadii[3] = strokeRadii[2]
        strokeRadii[4] = path.third * density; strokeRadii[5] = strokeRadii[4]
        strokeRadii[6] = path.fourth * density; strokeRadii[7] = strokeRadii[6]
        stroke?.pathEffect = if (v.dash > 0f) DashPathEffect(floatArrayOf(v.dash * density, v.gap * density), 0f) else null
        if (hasBorder && solidBorder && !borderIsRing) {
            colors[0] = v.borderColors.first
            colors[1] = v.borderColors.second
            colors[2] = v.borderColors.third
            colors[3] = v.borderColors.fourth
            splitBorder = v.split
        }
        radii[1] = v.radiusY.first * density
        radii[3] = v.radiusY.second * density
        radii[5] = v.radiusY.third * density
        radii[7] = v.radiusY.fourth * density
        hasAnyRadius = radii.any { it > 0f }
        hasUniformRadius = radii.all { it == radii[0] }
        resolveBackgroundInset()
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
    val uniformRadiusPx: Float get() = radii[0]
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
    var borderStyleKind = 0
        private set
    private val solidBorder get() = borderStyleKind == 0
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
        borderStyleKind = borderStyle and 0x0F
        val sides = (borderStyle ushr 4) and 0x0F
        borderSidesMask = if (sides == 0) 0x0F else sides
        borderIsRing = borderStyle and 0x200 != 0
        paddingBoxClip = borderStyle and 0x100 != 0
        // The display list supplies the exact widths separately when they differ.
        fun width(bit: Int) = if (borderSidesMask and bit != 0) borderWidthPx else 0f
        applyBorderWidths(width(1), width(2), width(4), width(8))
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
        this.borderWidthPx = borderWidthPx
        if (hasBorder) {
            val paint = stroke ?: Paint(Paint.ANTI_ALIAS_FLAG).also {
                it.style = Paint.Style.STROKE
                stroke = it
            }
            paint.color = borderArgb
            paint.strokeWidth = borderWidthPx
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

    fun clipToBounds(canvas: Canvas, left: Float, top: Float, right: Float, bottom: Float, corners: FloatArray = radii) {
        if (hasAnyRadius && right > left && bottom > top) {
            clipPath.rewind()
            rect.set(left, top, right, bottom)
            clipPath.addRoundRect(rect, corners, Path.Direction.CW)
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

        hasShadow = colorArgb ushr 24 != 0
        if (hasShadow) {
            val shadowPaint = shadow ?: Paint(Paint.ANTI_ALIAS_FLAG).also { shadow = it }
            shadowPaint.color = colorArgb
            shadowPaint.maskFilter = if (radiusPx > 0f) {
                BlurMaskFilter(radiusPx, BlurMaskFilter.Blur.NORMAL)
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
                shadowPath.addRoundRect(rect, radii, Path.Direction.CW)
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
        // Shrink only the painted shape. The gradient still spans the original box.
        val paint = when {
            gradStopCount >= 2 -> gradientPaint(w, h)
            hasBg -> checkNotNull(fill)
            else -> return
        }
        if (backgroundInsetPx > 0f) {
            drawStrokeShape(canvas, w, h, backgroundInsetPx, paint)
        } else {
            drawFill(canvas, w, h, paint)
        }
    }

    /** Configure this shared CSS box renderer from a decoded `INLINE_BOX` command once outside `onDraw`. */
    fun applyInlineBox(box: BakeInlineBoxPaint, density: Float) {
        val op = box.opacity.coerceIn(0f, 1f)
        val bg = scaleInlineAlpha(box.bgArgb, op)
        val bt = box.borderTop * density
        val br = box.borderRight * density
        val bb = box.borderBottom * density
        val bl = box.borderLeft * density
        val widths = floatArrayOf(bt, br, bb, bl)
        val rawColors = intArrayOf(box.borderColorTop, box.borderColorRight, box.borderColorBottom, box.borderColorLeft)
        val styleKind = box.borderStyle and 0x0F
        var maxW = 0f
        var sidesMask = 0
        var firstColor = 0
        var hasAnyBorder = false
        var isSplit = false
        for (i in 0..3) {
            val c = scaleInlineAlpha(rawColors[i], op)
            val active = widths[i] > 0f && styleKind != 3 && (c ushr 24) != 0
            colors[i] = if (active) c else 0
            if (active) {
                sidesMask = sidesMask or (1 shl i)
                if (widths[i] > maxW) maxW = widths[i]
                if (!hasAnyBorder) {
                    firstColor = c
                    hasAnyBorder = true
                } else if (c != firstColor) {
                    isSplit = true
                }
            }
        }
        val tl = box.radiusTl * density
        val tr = box.radiusTr * density
        val bbr = box.radiusBr * density
        val bbl = box.radiusBl * density
        var styleBits = (if (hasAnyBorder) styleKind else 3) and 0x0F
        styleBits = styleBits or ((sidesMask and 0x0F) shl 4)
        if (box.backgroundClip == 1) styleBits = styleBits or 0x100
        if (box.borderIsRing) styleBits = styleBits or 0x200

        applyVisual(bg, tl, tr, bbr, bbl, maxW, if (hasAnyBorder) firstColor else 0, styleBits, false)
        applyBorderWidths(bt, br, bb, bl)
        contour[0] = (tl - bl).coerceAtLeast(0f)
        contour[1] = (tl - bt).coerceAtLeast(0f)
        contour[2] = (tr - br).coerceAtLeast(0f)
        contour[3] = (tr - bt).coerceAtLeast(0f)
        contour[4] = (bbr - br).coerceAtLeast(0f)
        contour[5] = (bbr - bb).coerceAtLeast(0f)
        contour[6] = (bbl - bl).coerceAtLeast(0f)
        contour[7] = (bbl - bb).coerceAtLeast(0f)
        setJoin(0, box.joinTlX * density); setJoin(1, box.joinTlY * density)
        setJoin(2, box.joinTrX * density); setJoin(3, box.joinTrY * density)
        setJoin(4, box.joinBrX * density); setJoin(5, box.joinBrY * density)
        setJoin(6, box.joinBlX * density); setJoin(7, box.joinBlY * density)
        val half = maxW * 0.5f
        strokeRadii[0] = (tl - half).coerceAtLeast(0f); strokeRadii[1] = strokeRadii[0]
        strokeRadii[2] = (tr - half).coerceAtLeast(0f); strokeRadii[3] = strokeRadii[2]
        strokeRadii[4] = (bbr - half).coerceAtLeast(0f); strokeRadii[5] = strokeRadii[4]
        strokeRadii[6] = (bbl - half).coerceAtLeast(0f); strokeRadii[7] = strokeRadii[6]
        unequal = hasAnyBorder && (bt != maxW || br != maxW || bb != maxW || bl != maxW)
        splitBorder = hasAnyBorder && isSplit
        resolveBackgroundInset()
        stroke?.let { sp ->
            sp.strokeCap = if (styleKind == 2) Paint.Cap.ROUND else Paint.Cap.BUTT
            sp.pathEffect = when (styleKind) {
                1 -> DashPathEffect(floatArrayOf(maxW * 3f, maxW * 2f), 0f)
                2 -> DashPathEffect(floatArrayOf(maxW, maxW * 2f), 0f)
                else -> null
            }
        }
    }

    /** Each side's border width, px (after `applyVisual`, which sets them all to the widest). */
    fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        sideWidths[0] = left; sideWidths[1] = top; sideWidths[2] = right; sideWidths[3] = bottom
        backgroundInsetPx = 0f
    }

    // Canvas antialiases fill and stroke separately. A solid opaque stroke can hide
    // the fill edge at its centerline, even at one device pixel.
    private fun resolveBackgroundInset() {
        val width = borderWidthPx
        backgroundInsetPx = if (hasAnyRadius && hasBorder && solidBorder && !borderIsRing &&
            !paddingBoxClip && !splitBorder && !unequal && borderSidesMask == 0x0F &&
            (colors[0] ushr 24) == 255 && sideWidths.all { it == width } &&
            radii[0] == radii[1] && radii[2] == radii[3] && radii[4] == radii[5] && radii[6] == radii[7]
        ) width * 0.5f else 0f
    }

    private fun drawStrokeShape(canvas: Canvas, w: Float, h: Float, half: Float, paint: Paint) {
        rect.set(half, half, w - half, h - half)
        if (hasUniformRadius) {
            val r = strokeRadii[0]
            canvas.drawRoundRect(rect, r, r, paint)
        } else {
            clipPath.rewind()
            clipPath.addRoundRect(rect, strokeRadii, Path.Direction.CW)
            canvas.drawPath(clipPath, paint)
        }
    }

    /** After `applyVisual`, which knows whether a border is drawn. */
    private fun setJoin(i: Int, px: Float) {
        val own = joins ?: if (hasBorder && px != 0f) FloatArray(8).also { joins = it } else return
        own[i] = px
    }

    private fun join(i: Int): Float {
        val own = joins
        return if (own == null) 0f else own[i]
    }

    /** Sets [clipPath] to the part of the box in which `side` (top, right, bottom, left) paints the border. */
    private fun sidePath(side: Int, w: Float, h: Float) {
        val next = (side + 1) % 4
        clipPath.rewind()
        clipPath.moveTo(if (side == 1 || side == 2) w else 0f, if (side >= 2) h else 0f)
        clipPath.lineTo(if (next == 1 || next == 2) w else 0f, if (next >= 2) h else 0f)
        clipPath.lineTo(joinX(next, w), joinY(next, h))
        clipPath.lineTo(joinX(side, w), joinY(side, h))
        clipPath.close()
    }

    /** Where the line between the two sides of `corner` (clockwise from the top left) ends. */
    private fun joinX(corner: Int, w: Float): Float {
        val x = join(corner * 2)
        return if (corner == 1 || corner == 2) w - sideWidths[2] - x else sideWidths[0] + x
    }

    private fun joinY(corner: Int, h: Float): Float {
        val y = join(corner * 2 + 1)
        return if (corner >= 2) h - sideWidths[3] - y else sideWidths[1] + y
    }

    fun drawBorder(canvas: Canvas, w: Float, h: Float) {
        if (!hasBorder || w <= 0f || h <= 0f) return
        val borderPaint = checkNotNull(stroke)
        if (borderIsRing || (solidBorder && (splitBorder || unequal))) {
            val ringPaint = ring ?: Paint(Paint.ANTI_ALIAS_FLAG).also { ring = it }
            ringPaint.color = borderPaint.color
            val ringPath = ringShape ?: Path().also { ringShape = it }
            ringPath.rewind()
            ringPath.fillType = Path.FillType.EVEN_ODD
            if (borderIsRing) {
                val bw = borderWidthPx
                rect.set(-bw, -bw, w + bw, h + bw)
                ringPath.addRoundRect(rect, contour, Path.Direction.CW)
                rect.set(0f, 0f, w, h)
                ringPath.addRoundRect(rect, radii, Path.Direction.CW)
            } else {
                // The border box less the padding box (CSS Backgrounds 3 §4.2), filled.
                val ins = sideWidths
                rect.set(0f, 0f, w, h)
                ringPath.addRoundRect(rect, radii, Path.Direction.CW)
                rect.set(ins[0], ins[1], w - ins[2], h - ins[3])
                if (rect.width() > 0f && rect.height() > 0f) ringPath.addRoundRect(rect, contour, Path.Direction.CW)
            }
            if (splitBorder) {
                val save = canvas.save()
                canvas.clipPath(ringPath)
                for (side in 0..3) {
                    val sc = colors[side]
                    if ((sc ushr 24) == 0) continue
                    ringPaint.color = sc
                    sidePath(side, w, h)
                    canvas.drawPath(clipPath, ringPaint)
                }
                canvas.restoreToCount(save)
            } else canvas.drawPath(ringPath, ringPaint)
            return
        }
        val half = borderWidthPx * 0.5f
        if (borderSidesMask == 0x0F && !splitBorder) {
            if (hasAnyRadius) {
                drawStrokeShape(canvas, w, h, half, borderPaint)
            } else {
                rect.set(half, half, w - half, h - half)
                canvas.drawRect(rect, borderPaint)
            }
        } else if (hasAnyRadius || splitBorder) {
            // Dashed/dotted or mixed per-side borders on rounded or 3-side wrapped boxes:
            // clip each active side to its corner-diagonal trapezoid and stroke the rounded path.
            val ringPath = ringShape ?: Path().also { ringShape = it }
            ringPath.rewind()
            rect.set(half, half, w - half, h - half)
            ringPath.addRoundRect(rect, strokeRadii, Path.Direction.CW)
            val prevColor = borderPaint.color
            for (side in 0..3) {
                if ((borderSidesMask and (1 shl side)) == 0) continue
                val sc = if (splitBorder) colors[side] else prevColor
                if ((sc ushr 24) == 0) continue
                val save = canvas.save()
                sidePath(side, w, h)
                canvas.clipPath(clipPath)
                borderPaint.color = sc
                canvas.drawPath(ringPath, borderPaint)
                canvas.restoreToCount(save)
            }
            borderPaint.color = prevColor
        } else {
            if ((borderSidesMask and 1) != 0) canvas.drawLine(0f, half, w, half, borderPaint)
            if ((borderSidesMask and 2) != 0) canvas.drawLine(w - half, 0f, w - half, h, borderPaint)
            if ((borderSidesMask and 4) != 0) canvas.drawLine(0f, h - half, w, h - half, borderPaint)
            if ((borderSidesMask and 8) != 0) canvas.drawLine(half, 0f, half, h, borderPaint)
        }
    }

    /** The insets of the padding box from the border box (left, top, right, bottom): each side's border width. */
    fun paddingBoxInsets(): FloatArray = sideWidths.copyOf()

    /** CSS overflow clips text at the padding edge, along its curve: text may reach into the padding. */
    fun clipToPaddingBox(canvas: Canvas, w: Float, h: Float) = clipChildren(canvas, 0f, 0f, w, h)

    /** Overflow clips descendants inside the border. A spread ring sits outside this box. */
    fun clipChildren(canvas: Canvas, x: Float, y: Float, w: Float, h: Float) {
        if (borderIsRing || borderWidthPx <= 0f) {
            clipToBounds(canvas, x, y, x + w, y + h)
            return
        }
        val (l, t, r, b) = sideWidths
        clipToBounds(canvas, x + l, y + t, x + w - r, y + h - b, contour)
    }

    /** Whether a clipping box shows its children at `(x, y)`: the edge of [clipChildren] without its corners. */
    fun showsChildrenAt(x: Float, y: Float, w: Int, h: Int): Boolean =
        borderIsRing || borderWidthPx <= 0f ||
            BakeHitTestLogic.isInsideBorder(x, y, w, h, sideWidths[0], sideWidths[1], sideWidths[2], sideWidths[3])

    /** `background-clip: padding-box`: the color or gradient fills the padding box only. */
    private fun drawPaddingBoxBackground(canvas: Canvas, w: Float, h: Float) {
        val ins = sideWidths
        val iw = w - ins[0] - ins[2]
        val ih = h - ins[1] - ins[3]
        if (iw <= 0f || ih <= 0f) return
        val paint = when {
            gradStopCount >= 2 -> gradientPaint(iw, ih)
            hasBg -> checkNotNull(fill)
            else -> return
        }
        canvas.save()
        canvas.translate(ins[0], ins[1])
        drawFill(canvas, iw, ih, paint, contour)
        canvas.restore()
    }

    private fun gradientPaint(w: Float, h: Float): Paint {
        val gradPaint = gradient ?: Paint(Paint.ANTI_ALIAS_FLAG).also { gradient = it }
        if (!gradDirty && gradShaderW == w && gradShaderH == h && gradPaint.shader != null) return gradPaint
        val colors = IntArray(gradStopCount) { gradColors[it] }
        val positions = FloatArray(gradStopCount) { gradStops[it] }
        gradPaint.shader = LinearGradient(
            endpoints[0], endpoints[1], endpoints[2], endpoints[3],
            colors, positions, Shader.TileMode.CLAMP,
        )
        gradShaderW = w
        gradShaderH = h
        gradDirty = false
        return gradPaint
    }

    private fun drawFill(canvas: Canvas, w: Float, h: Float, paint: Paint, corners: FloatArray = radii) {
        val rounded = if (corners === radii) hasAnyRadius else corners.any { it > 0f }
        if (rounded) {
            rect.set(0f, 0f, w, h)
            if (corners === radii && hasUniformRadius) {
                canvas.drawRoundRect(rect, uniformRadiusPx, uniformRadiusPx, paint)
            } else {
                clipPath.rewind()
                clipPath.addRoundRect(rect, corners, Path.Direction.CW)
                canvas.drawPath(clipPath, paint)
            }
        } else {
            canvas.drawRect(0f, 0f, w, h, paint)
        }
    }
}
