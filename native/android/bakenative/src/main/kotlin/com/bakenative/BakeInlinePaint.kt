package com.bakenative

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Build
import android.text.TextPaint
import kotlin.math.max
import kotlin.math.roundToInt

/** Unpack a 16-bit 1/64 px LayoutUnit back to logical dp/px. */
internal fun unpackLayoutUnit(units: Int): Float = (units and 0xFFFF).toFloat() / 64f

/** Decoded `INLINE_BOX` (tag 11) command in paragraph-view logical coordinates (dp). */
internal data class BakeInlineBoxPaint(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val bgArgb: Int,
    val borderArgb: Int,
    val borderTop: Float,
    val borderRight: Float,
    val borderBottom: Float,
    val borderLeft: Float,
    val borderStyle: Int,
    val radiusTl: Float,
    val radiusTr: Float,
    val radiusBr: Float,
    val radiusBl: Float,
    val opacity: Float,
    val backgroundClip: Int,
    val borderIsRing: Boolean,
)

/** Decoded `INLINE_TEXT` (tag 12) command in paragraph-view logical coordinates (dp). */
internal data class BakeInlineTextFragment(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val runIndex: Int,
    val rtl: Boolean,
    val baseline: Float,
    val ascent: Float,
    val descent: Float,
    val utf16Start: Int,
    val utf16End: Int,
    val line: Int,
)

/** Retained styled text run backing `BakeInlineTextFragment` rendering. */
internal data class BakeInlineRun(
    val text: String,
    val fontFamily: String,
    val argb: Int,
    val fontSizeDp: Float,
    val weight: Int,
    val italic: Boolean,
    val textDecoration: Int,
    val letterSpacingDp: Float,
    val lineHeightDp: Float,
)

internal class BakeInlineDrawState {
    val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    val path = Path()
    val rect = RectF()
    val radii = FloatArray(8)
}

internal fun BakeText.applyInlinePaint(
    boxes: List<BakeInlineBoxPaint>,
    fragments: List<BakeInlineTextFragment>,
) {
    val nextBoxes = if (boxes.isEmpty()) emptyList() else ArrayList(boxes)
    val nextFragments = if (fragments.isEmpty()) emptyList() else ArrayList(fragments)
    if (inlineBoxes == nextBoxes && inlineFragments == nextFragments) return
    inlineBoxes = nextBoxes
    inlineFragments = nextFragments
    if (!hasInlinePaint) {
        inlineRuns = emptyList()
    }
    invalidate()
}

internal fun BakeText.applyInlineRuns(runs: List<BakeInlineRun>) {
    if (inlineRuns == runs) return
    inlineRuns = runs
    invalidate()
}

internal fun BakeText.drawInlineBoxes(canvas: Canvas) {
    if (inlineBoxes.isEmpty()) return
    val state = inlineDrawState ?: BakeInlineDrawState().also { inlineDrawState = it }
    val d = density
    for (box in inlineBoxes) {
        if (box.w <= 0f || box.h <= 0f || box.opacity <= 0.001f) continue
        val left = box.x * d
        val top = box.y * d
        val right = (box.x + box.w) * d
        val bottom = (box.y + box.h) * d
        val bt = box.borderTop * d
        val br = box.borderRight * d
        val bb = box.borderBottom * d
        val bl = box.borderLeft * d
        val hasBg = (box.bgArgb ushr 24) != 0
        val hasBorder = box.borderStyle != 3 && (box.borderArgb ushr 24) != 0 &&
            (bt > 0f || br > 0f || bb > 0f || bl > 0f)
        if (!hasBg && !hasBorder) continue

        val op = box.opacity.coerceIn(0f, 1f)
        val tl = box.radiusTl * d
        val tr = box.radiusTr * d
        val bbr = box.radiusBr * d
        val bbl = box.radiusBl * d

        if (hasBg) {
            val fl: Float
            val ft: Float
            val fr: Float
            val fb: Float
            if (box.backgroundClip == 1 && hasBorder) {
                fl = left + bl
                ft = top + bt
                fr = right - br
                fb = bottom - bb
                state.radii[0] = (tl - max(bt, bl)).coerceAtLeast(0f)
                state.radii[1] = state.radii[0]
                state.radii[2] = (tr - max(bt, br)).coerceAtLeast(0f)
                state.radii[3] = state.radii[2]
                state.radii[4] = (bbr - max(bb, br)).coerceAtLeast(0f)
                state.radii[5] = state.radii[4]
                state.radii[6] = (bbl - max(bb, bl)).coerceAtLeast(0f)
                state.radii[7] = state.radii[6]
            } else {
                fl = left
                ft = top
                fr = right
                fb = bottom
                state.radii[0] = tl; state.radii[1] = tl
                state.radii[2] = tr; state.radii[3] = tr
                state.radii[4] = bbr; state.radii[5] = bbr
                state.radii[6] = bbl; state.radii[7] = bbl
            }
            if (fr > fl && fb > ft) {
                state.fillPaint.color = scaleArgbAlpha(box.bgArgb, op)
                state.rect.set(fl, ft, fr, fb)
                state.path.reset()
                state.path.addRoundRect(state.rect, state.radii, Path.Direction.CW)
                canvas.drawPath(state.path, state.fillPaint)
            }
        }

        if (hasBorder) {
            val borderColor = scaleArgbAlpha(box.borderArgb, op)
            val uniform = bt == br && bt == bb && bt == bl && bt > 0f
            if (uniform) {
                val half = bt * 0.5f
                if (right - left > bt && bottom - top > bt) {
                    val sp = state.strokePaint
                    sp.color = borderColor
                    sp.strokeWidth = bt
                    sp.pathEffect = when (box.borderStyle) {
                        1 -> DashPathEffect(floatArrayOf(bt * 3f, bt * 2f), 0f)
                        2 -> DashPathEffect(floatArrayOf(bt, bt * 2f), 0f)
                        else -> null
                    }
                    sp.strokeCap = if (box.borderStyle == 2) Paint.Cap.ROUND else Paint.Cap.BUTT
                    state.radii[0] = (tl - half).coerceAtLeast(0f); state.radii[1] = state.radii[0]
                    state.radii[2] = (tr - half).coerceAtLeast(0f); state.radii[3] = state.radii[2]
                    state.radii[4] = (bbr - half).coerceAtLeast(0f); state.radii[5] = state.radii[4]
                    state.radii[6] = (bbl - half).coerceAtLeast(0f); state.radii[7] = state.radii[6]
                    state.rect.set(left + half, top + half, right - half, bottom - half)
                    state.path.reset()
                    state.path.addRoundRect(state.rect, state.radii, Path.Direction.CW)
                    canvas.drawPath(state.path, sp)
                }
            } else {
                state.fillPaint.color = borderColor
                if (bt > 0f) canvas.drawRect(left, top, right, top + bt, state.fillPaint)
                if (bb > 0f) canvas.drawRect(left, bottom - bb, right, bottom, state.fillPaint)
                if (bl > 0f) canvas.drawRect(left, top, left + bl, bottom, state.fillPaint)
                if (br > 0f) canvas.drawRect(right - br, top, right, bottom, state.fillPaint)
            }
        }
    }
}

internal fun BakeText.drawInlineFragments(canvas: Canvas): Boolean {
    if (inlineFragments.isEmpty() || inlineRuns.isEmpty()) return false
    val d = density
    val rp = runPaint ?: TextPaint(paint).also { runPaint = it }
    for (frag in inlineFragments) {
        if (frag.runIndex !in inlineRuns.indices) continue
        val run = inlineRuns[frag.runIndex]
        val s = frag.utf16Start
        val e = frag.utf16End
        if (s < 0 || e <= s || e > run.text.length) continue
        val slice = run.text.substring(s, e)
        rp.set(paint)
        rp.shader = null
        rp.color = run.argb
        rp.textSize = run.fontSizeDp * d
        rp.letterSpacing = if (run.fontSizeDp > 0f) run.letterSpacingDp / run.fontSizeDp else 0f
        val families = if (run.fontFamily.isNotEmpty()) parseCssFamilyList(run.fontFamily) else fontFamilies
        rp.typeface = BakeFontRegistry.resolve(
            families,
            run.weight,
            run.italic,
            fontSynthesis,
            slice,
        )?.primaryTypeface ?: BakeTypefaceCache.getForText(slice, run.weight, run.italic, fontSynthesis)

        val drawX = frag.x * d
        val baselineY = frag.baseline * d
        canvas.drawTextRun(slice, 0, slice.length, 0, slice.length, drawX, baselineY, frag.rtl, rp)

        val deco = run.textDecoration and 3
        val fragW = frag.w * d
        if (deco != 0 && fragW > 0.5f) {
            decorationPaint.color = run.argb
            if ((deco and 1) != 0) {
                val ul = computeUnderlineRectPx(
                    baselinePx = baselineY,
                    fontSizePx = rp.textSize,
                    explicitOffsetCssPx = underlineOffsetDp.takeIf { it.isFinite() },
                    density = d,
                )
                canvas.drawRect(drawX, ul.topPx, drawX + fragW, ul.topPx + ul.heightPx, decorationPaint)
            }
            if ((deco and 2) != 0) {
                val metrics = BakeTextLayoutMath.computeDecorationMetrics(
                    baselineY = baselineY,
                    textSizePx = rp.textSize,
                    underlinePosPx = if (Build.VERSION.SDK_INT >= 29) rp.underlinePosition else 0f,
                    underlineThickPx = if (Build.VERSION.SDK_INT >= 29) rp.underlineThickness else 0f,
                    strikePosPx = if (Build.VERSION.SDK_INT >= 29) rp.strikeThruPosition else 0f,
                    strikeThickPx = if (Build.VERSION.SDK_INT >= 29) rp.strikeThruThickness else 0f,
                )
                canvas.drawRect(
                    drawX,
                    metrics.strikeTop,
                    drawX + fragW,
                    metrics.strikeTop + metrics.strikeThickness,
                    decorationPaint,
                )
            }
        }
    }
    return true
}

private fun scaleArgbAlpha(argb: Int, opacity: Float): Int {
    if (opacity >= 0.999f) return argb
    val a = (((argb ushr 24) and 0xFF) * opacity).roundToInt().coerceIn(0, 255)
    return (a shl 24) or (argb and 0x00FF_FFFF)
}
