package com.bakenative

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.TextUtils
import com.bakenative.batch.ensureStyledText
import com.bakenative.newer.Text29
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

/** The font of the text that is drawn now. Views draw on one thread, and a redraw makes no object. */
private val drawnFont = Paint.FontMetrics()

/**
 * The lines of a text that is not one line drawn directly, for a content box of [widthPx]. They are the lines
 * the core measured: [BakeTextLineBreaker] makes both.
 */
internal fun BakeText.ensureLayout(widthPx: Float): StaticLayout {
    ensureStyledText()
    val widthUnits = BakeTextLineBreaker.widthUnits(widthPx.toDouble())
    val existing = staticLayout
    if (!layoutDirty && existing != null && layoutWidthPx == widthUnits) return existing
    layoutRuns = null
    val sl = styledText?.let { styledLayout(it, widthPx) } ?: plainLayout(widthUnits)
    staticLayout = sl
    layoutWidthPx = widthUnits
    layoutDirty = false
    return sl
}

/** A paragraph of several styles whose own line fragments cannot be drawn. */
private fun BakeText.styledLayout(styled: CharSequence, widthPx: Float): StaticLayout {
    // The core measures without the spacing and adds it. With spacing Android draws no ligatures, which can be wider.
    val desired = Layout.getDesiredWidth(styled, paint)
    // The line height of the first run. In a higher box the core has counted more lines.
    val lineH = if (lineHeightPx > 0f) lineHeightPx else paint.fontMetrics.run { descent - ascent }
    val oneLineBox = maxLines == 1 || height - insetTopPx - insetBottomPx < lineH * 1.5f
    val whole = (maxLines == 1 && textOverflow == 0) || (oneLineBox && desired - widthPx <= 3f * density)
    val width = ceil(if (whole) max(widthPx, desired) else widthPx).toInt()
    val builder = StaticLayout.Builder.obtain(styled, 0, styled.length, paint, max(1, width))
        .setAlignment(
            when (textAlign) {
                1 -> Layout.Alignment.ALIGN_CENTER
                2 -> Layout.Alignment.ALIGN_OPPOSITE
                else -> Layout.Alignment.ALIGN_NORMAL
            },
        )
        .setIncludePad(false)
        .setTextDirection(directionHeuristic())
    if (textAlign == 3) builder.setJustificationMode(Layout.JUSTIFICATION_MODE_INTER_WORD)
    if (clampLines() > 0) {
        builder.setMaxLines(clampLines())
        if (endsInEllipsis()) builder.setEllipsize(TextUtils.TruncateAt.END)
    }
    return builder.build()
}

private fun BakeText.directionHeuristic() =
    if (textDirection == 1) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR

private fun BakeText.clampLines(): Int = if (maxLines > 0) maxLines else if (textOverflow == 1) 1 else 0

/** A clamp to several lines always ends in `…`: `setMaxLines` alone keeps the lines after it. */
private fun BakeText.endsInEllipsis(): Boolean = clampLines() > 0 && (textOverflow == 1 || clampLines() > 1)

/** One line in any box, or a text that fits. */
private fun BakeText.staysWhole(widestPx: Float, widthUnits: Int, spacingSlackDp: Float = 3f): Boolean {
    // The core measures without the spacing and adds it, so its width and the drawn one can differ (#611).
    val slackDp = if (lastLetterSpacingPx == 0f) BakeTextLineBreaker.SLACK_DP else spacingSlackDp
    return (maxLines == 1 && textOverflow == 0) ||
        BakeTextLineBreaker.staysWhole(widestPx, widthUnits, density, slackDp)
}

private fun BakeText.plainLayout(widthUnits: Int): StaticLayout {
    val runs = resolvedRuns
    val fm = paint.fontMetrics
    val lineH = if (lineHeightPx > 0f) lineHeightPx else fm.descent - fm.ascent
    val oneLineBox = maxLines == 1 || ' ' !in textValue || height - insetTopPx - insetBottomPx < lineH * 1.5f
    val whole = staysWhole(
        BakeTextLineBreaker.widestLinePx(textValue, paint, runs, measuredLines),
        widthUnits,
        // In a higher box the core has counted more lines.
        if (oneLineBox) 3f else BakeTextLineBreaker.SLACK_DP,
    )
    // Lines drawn by the layout are cut out one by one, so they must not lie over each other.
    val extra = (lineHeightPx - (fm.descent - fm.ascent)).coerceAtLeast(0f) * BakeTextLineBreaker.LAYOUT_SCALE
    fun buildLayout(src: CharSequence, limitLines: Int): StaticLayout =
        BakeTextLineBreaker.breakLines(
            if (lastLetterSpacingPx == 0f) src else withoutSpacingAtBreaks(src), paint, widthUnits, whole,
        ) {
            setTextDirection(directionHeuristic())
            setLineSpacing(extra, 1f)
            if (textAlign == 3) setJustificationMode(Layout.JUSTIFICATION_MODE_INTER_WORD)
            if (limitLines > 0) setMaxLines(limitLines)
        }
    val clampLines = clampLines()
    val layoutText = BakeTextLineBreaker.lineText(textValue, runs)
    val lineRuns = runs?.let { BakeTextLineBreaker.lineRuns(textValue, layoutText, it) }
    layoutRuns = lineRuns
    val layoutSource = if (lineRuns != null) BakeFontRegistry.toSpannable(layoutText, lineRuns) else layoutText
    if (!endsInEllipsis()) return buildLayout(layoutSource, clampLines)
    // Wrap at word boundaries first, then clamp to `clampLines` with a trailing `…`,
    // matching Chromium `-webkit-line-clamp` (and GPUI `wrap_text_lines`).
    val unclamped = buildLayout(layoutSource, 0)
    if (unclamped.lineCount <= clampLines) return unclamped
    val lineStart = unclamped.getLineStart(clampLines - 1)
    val lineEnd = unclamped.getLineEnd(clampLines - 1)
    val prefix = layoutText.substring(0, lineStart)
    // No line ends inside the last one, and an added character in it would take room and let `…` go to a line
    // of its own.
    var last = withoutLineBreakMarks(layoutText, lineStart, lineEnd).trimEnd('\n', '\r')
    val clampedRuns = lineRuns?.let { BakeTextLineBreaker.runsWithoutBreaks(layoutText, lineStart, it) }
    layoutRuns = clampedRuns
    val rtl = textDirection == 1
    BakeTextLineBreaker.atLayoutSize(paint) {
        while (last.isNotEmpty()) {
            val candidate = "$last…"
            val adv = paint.getRunAdvance(candidate, 0, candidate.length, 0, candidate.length, rtl, candidate.length)
            if (adv <= widthUnits) break
            last = BakeTextLayoutMath.dropLastCodePoint(last)
        }
    }
    fun clamped(): StaticLayout {
        val clampedText = "$prefix$last…"
        val source = if (clampedRuns != null) BakeFontRegistry.toSpannable(clampedText, clampedRuns) else clampedText
        return buildLayout(source, clampLines)
    }
    // `paint` measures one font; with several, `…` can still wrap onto a line of its own.
    var fitted = clamped()
    while (fitted.lineCount > clampLines && last.isNotEmpty()) {
        last = BakeTextLayoutMath.dropLastCodePoint(last)
        fitted = clamped()
    }
    return fitted
}

internal fun BakeText.drawBakeText(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    if (w <= 0f || h <= 0f) return
    val activeOv = effectsOverlay?.takeIf { it.isActive }
    val opacityLayer = if (activeOv != null && visualOpacity > 0f && visualOpacity < 1f) {
        canvas.saveLayerAlpha(
            -activeOv.outsetLeftPx,
            -activeOv.outsetTopPx,
            w + activeOv.outsetRightPx,
            h + activeOv.outsetBottomPx,
            (visualOpacity * 255f).roundToInt().coerceIn(0, 255),
        )
    } else {
        -1
    }
    try {
        drawBakeTextBody(canvas, w, h)
    } finally {
        if (opacityLayer >= 0) canvas.restoreToCount(opacityLayer)
    }
}

private fun BakeText.drawBakeTextBody(canvas: Canvas, w: Float, h: Float) {
    val ov = effectsOverlay
    val hasEffects = ov != null && ov.isActive
    if (hasEffects) {
        ov!!.draw(canvas)
    } else {
        box.drawShadow(canvas, w, h)
        box.drawBackground(canvas, w, h)
        bgImgDrawer?.draw(canvas, box, w, h, density)
    }
    if (hasInlinePaint) {
        val save = if (box.overflowClip) canvas.save() else -1
        if (save >= 0) box.clipToPaddingBox(canvas, w, h)
        drawInlineBoxes(canvas)
        val drewFragments = drawInlineFragments(canvas)
        if (save >= 0) canvas.restoreToCount(save)
        if (drewFragments || inlineFragments.isEmpty()) {
            if (!hasEffects) box.drawBorder(canvas, w, h)
            return
        }
    }
    if (textValue.isNotEmpty()) {
        val contentW = contentWidthPx()
        val widthUnits = BakeTextLineBreaker.widthUnits(contentW.toDouble())
        ensureStyledText()
        refreshFontIfNeeded()
        val runs = resolvedRuns
        val hasMixedRuns = styledText != null || runs != null
        if (directMeasuredWidthPx != widthUnits) {
            directLine = null
            directMeasuredWidthPx = widthUnits
            if (!hasMixedRuns && textDirection == 0 && textAlign != 3 && textValue.indexOf('\n') < 0 && textValue.indexOf('\r') < 0) {
                val line = BakeTextLineBreaker.atLayoutSize(paint) {
                    val shaped = measuredLines?.line(textValue, paint)
                    val advance = BakeTextLineBreaker.advance(textValue, 0, textValue.length, paint, shaped)
                    measuredDirectW = max(0f, advance / BakeTextLineBreaker.LAYOUT_SCALE)
                    shaped
                }
                canUseDirectSingleLine = staysWhole(measuredDirectW, widthUnits)
                if (canUseDirectSingleLine) directLine = line
            } else {
                canUseDirectSingleLine = false
            }
        }
        if (canUseDirectSingleLine) {
            drawDirectSingleLine(canvas, w, h)
            if (!hasEffects) box.drawBorder(canvas, w, h)
            return
        }
        drawMultiLineLayout(canvas, w, h, contentW)
    }
    if (!hasEffects) box.drawBorder(canvas, w, h)
}

private fun BakeText.drawDirectSingleLine(
    canvas: Canvas,
    w: Float,
    h: Float,
) {
    paint.getFontMetrics(drawnFont)
    val fm = drawnFont
    // Chromium's content area: ascent and descent each rounded to a device pixel.
    val ascentPx = round(-fm.ascent)
    val textH = (ascentPx + round(fm.descent)).coerceAtLeast(1f)
    val baselineY = BakeTextLayoutMath.lineBaseline(0, insetTopPx, lineHeightPx, ascentPx, textH)
    val drawX = lineOrigin(measuredDirectW)
    val save = if (box.overflowClip) canvas.save() else -1
    if (save >= 0) box.clipToPaddingBox(canvas, w, h)
    val line = directLine
    val end = textValue.length
    drawTextWithShadows(canvas) { c, p, ox, oy ->
        if (p.maskFilter != null) {
            // The radius of a blur would be scaled with the canvas.
            c.drawText(textValue, drawX + ox, baselineY + oy, p)
        } else {
            // The letters are those that were measured. The canvas brings them to their size on the screen.
            val scaled = c.save()
            c.translate(drawX + ox, baselineY + oy)
            c.scale(1f / BakeTextLineBreaker.LAYOUT_SCALE, 1f / BakeTextLineBreaker.LAYOUT_SCALE)
            BakeTextLineBreaker.atLayoutSize(p) {
                if (Build.VERSION.SDK_INT >= 29 && line != null) {
                    Text29.draw(c, line, end, 0f, 0f, p)
                } else {
                    c.drawText(textValue, 0f, 0f, p)
                }
            }
            c.restoreToCount(scaled)
        }
    }
    drawTextDecorations(canvas, drawX, measuredDirectW, baselineY)
    if (save >= 0) canvas.restoreToCount(save)
}

private fun BakeText.drawMultiLineLayout(
    canvas: Canvas,
    w: Float,
    h: Float,
    contentW: Float,
) {
    val sl = ensureLayout(contentW)
    val runs = layoutRuns
    val save = canvas.save()
    if (box.overflowClip) box.clipToPaddingBox(canvas, w, h)
    paint.getFontMetrics(drawnFont)
    val fm = drawnFont
    val ascentPx = round(-fm.ascent)
    val textH = (ascentPx + round(fm.descent)).coerceAtLeast(1f)
    if (styledText != null) {
        canvas.translate(insetLeftPx, insetTopPx)
        sl.draw(canvas)
    } else if (textDirection == 0 && textAlign != 3 && (runs == null || !sl.hasRunFromRightToLeft(runs))) {
        val src = sl.text
        for (i in 0 until sl.lineCount) {
            val start = sl.getLineStart(i)
            var end = sl.getLineEnd(i)
            while (end > start && (src[end - 1] == '\n' || src[end - 1] == '\r')) {
                end--
            }
            val baselineY = BakeTextLayoutMath.lineBaseline(i, insetTopPx, lineHeightPx, ascentPx, textH)
            val hasDecoration = (lastTextDecoration and 3) != 0
            val hasBreaks = runs == null && nextLineBreakMark(src, start, end) < end
            val advance = when {
                textAlign == 0 && !hasDecoration -> 0f
                runs != null && lastLetterSpacingPx != 0f -> {
                    measureMixedRunsAdvance(src, start, sl.getLineVisibleEnd(i), runs)
                }
                // Measured now, with the paint back at its size in device pixels.
                lastLetterSpacingPx == 0f -> sl.getLineMax(i)
                hasBreaks -> {
                    // As it is drawn: the paint adds its spacing to an added character too.
                    val shown = withoutLineBreakMarks(src, start, sl.getLineVisibleEnd(i))
                    paint.getRunAdvance(shown, 0, shown.length, 0, shown.length, false, shown.length)
                }
                else -> {
                    val visibleEnd = sl.getLineVisibleEnd(i)
                    paint.getRunAdvance(src, start, visibleEnd, start, visibleEnd, false, visibleEnd)
                }
            }
            val lineX = lineOrigin(if (textAlign == 0) 0f else advance)
            if (runs != null) {
                drawTextWithShadows(canvas) { c, p, ox, oy ->
                    drawMixedRunsSegment(c, src, start, end, lineX + ox, baselineY + oy, p, runs)
                }
            } else if (hasBreaks) {
                val cleaned = withoutLineBreakMarks(src, start, end)
                drawTextWithShadows(canvas) { c, p, ox, oy ->
                    c.drawText(cleaned, lineX + ox, baselineY + oy, p)
                }
            } else {
                drawTextWithShadows(canvas) { c, p, ox, oy ->
                    c.drawText(src, start, end, lineX + ox, baselineY + oy, p)
                }
            }
            if (hasDecoration) {
                drawTextDecorations(canvas, lineX, advance, baselineY)
            }
        }
    } else {
        // Right-to-left and justified text is drawn by the layout itself, for the order of its runs, Arabic
        // shaping and the space between words. The canvas is scaled to the layout's own pixels, so nothing
        // breaks the lines a second time. Each line goes to its own baseline and edge.
        val toPx = 1f / BakeTextLineBreaker.LAYOUT_SCALE
        // Letters may reach this far out of their line.
        val beside = 10000f / toPx
        for (i in 0 until sl.lineCount) {
            val targetBaseline = BakeTextLayoutMath.lineBaseline(i, insetTopPx, lineHeightPx, ascentPx, textH)
            var lineX = 0f
            var lineW = 0f
            BakeTextLineBreaker.atLayoutSize(paint) {
                val lineLeft = sl.getLineLeft(i) * toPx
                val lineRight = sl.getLineRight(i) * toPx
                val lineDx = BakeTextLayoutMath.computeRtlLineDx(textDirection, textAlign, contentW, lineLeft, lineRight)
                lineX = insetLeftPx + lineDx + lineLeft
                lineW = lineRight - lineLeft
                val lineSave = canvas.save()
                canvas.translate(insetLeftPx + lineDx, targetBaseline - sl.getLineBaseline(i) * toPx)
                canvas.scale(toPx, toPx)
                if (sl.lineCount > 1) {
                    val clipTop = sl.getLineTop(i) - if (i == 0) beside else 0f
                    val clipBottom = sl.getLineBottom(i) + if (i == sl.lineCount - 1) beside else 0f
                    canvas.clipRect(-beside, clipTop, sl.width + beside, clipBottom)
                }
                paint.isUnderlineText = false
                paint.isStrikeThruText = (lastTextDecoration and 2) != 0
                sl.draw(canvas)
                paint.isStrikeThruText = false
                canvas.restoreToCount(lineSave)
            }
            if ((lastTextDecoration and 1) != 0) {
                drawTextDecorations(
                    canvas = canvas,
                    lineX = lineX,
                    lineWidth = lineW,
                    baselineY = targetBaseline,
                    decorationMask = 1,
                    applyOriginOffset = false,
                )
            }
        }
    }
    canvas.restoreToCount(save)
}

/** The exact width of the content box. The view itself is on whole pixels. */
internal fun BakeText.contentWidthPx(): Float = (width - insetLeftPx - insetRightPx).coerceAtLeast(0f)

/** True when the runs of a line are not drawn in the order of the text. Then `StaticLayout` puts them in order. */
private fun StaticLayout.hasRunFromRightToLeft(runs: List<BakeFontRun>): Boolean {
    for (i in runs.indices) if (runs[i].start < text.length && isRtlCharAt(runs[i].start)) return true
    return false
}

private fun BakeText.lineOrigin(advance: Float): Float =
    BakeTextLayoutMath.computeLineOrigin(
        insetLeftPx = insetLeftPx,
        width = contentWidthPx(),
        advance = advance,
        textAlign = textAlign,
        noWrap = maxLines == 1 && textOverflow == 0,
        letterSpacingPx = lastLetterSpacingPx,
        adjustPreApi35Tracking = Build.VERSION.SDK_INT < 35,
    )

private fun BakeText.measureMixedRunsAdvance(
    src: CharSequence,
    start: Int,
    end: Int,
    runs: List<BakeFontRun>,
): Float {
    val rp = runPaint ?: TextPaint(paint).also { runPaint = it }
    rp.set(paint)
    var total = 0f
    forEachDrawnPart(src, start, end, runs) { from, to, typeface ->
        rp.typeface = typeface
        total += rp.getRunAdvance(src, from, to, from, to, false, to)
    }
    return total
}

/** The parts of a line in one font each, without the characters that are only there to break lines. */
private inline fun forEachDrawnPart(
    src: CharSequence,
    start: Int,
    end: Int,
    runs: List<BakeFontRun>,
    part: (from: Int, to: Int, typeface: Typeface) -> Unit,
) {
    for (run in runs) {
        var from = max(start, run.start)
        val runEnd = min(end, run.end)
        while (from < runEnd) {
            val to = nextLineBreakMark(src, from, runEnd)
            if (to > from) part(from, to, run.typeface)
            from = to + 1
        }
    }
}

private fun BakeText.drawTextDecorations(
    canvas: Canvas,
    lineX: Float,
    lineWidth: Float,
    baselineY: Float,
    decorationMask: Int = lastTextDecoration,
    applyOriginOffset: Boolean = true,
) {
    val active = decorationMask and lastTextDecoration and 3
    if (active == 0 || lineWidth <= 0.5f) return
    val x = if (applyOriginOffset) {
        BakeTextLayoutMath.computeDecorationStartX(lineX, lastLetterSpacingPx, Build.VERSION.SDK_INT < 35)
    } else {
        lineX
    }
    decorationPaint.color = lastArgb
    if ((active and 1) != 0) {
        val ul = computeUnderlineRectPx(
            baselinePx = baselineY,
            fontSizePx = paint.textSize,
            explicitOffsetCssPx = underlineOffsetDp.takeIf { it.isFinite() },
            density = density,
        )
        canvas.drawRect(x, ul.topPx, x + lineWidth, ul.topPx + ul.heightPx, decorationPaint)
    }
    if ((active and 2) != 0) {
        val metrics = BakeTextLayoutMath.computeDecorationMetrics(
            baselineY = baselineY,
            textSizePx = paint.textSize,
            strikePosPx = if (Build.VERSION.SDK_INT >= 29) Text29.strikePosition(paint) else 0f,
            strikeThickPx = if (Build.VERSION.SDK_INT >= 29) Text29.strikeThickness(paint) else 0f,
        )
        canvas.drawRect(x, metrics.strikeTop, x + lineWidth, metrics.strikeTop + metrics.strikeThickness, decorationPaint)
    }
}

private fun BakeText.drawTextWithShadows(
    canvas: Canvas,
    drawAt: (Canvas, TextPaint, Float, Float) -> Unit,
) {
    if (textShadows.isNotEmpty()) {
        val sp = shadowPaint ?: TextPaint(paint).also { shadowPaint = it }
        drawBakeTextShadows(canvas, textShadows, paint, sp, drawAt)
    }
    drawAt(canvas, paint, 0f, 0f)
}

private fun BakeText.drawMixedRunsSegment(
    canvas: Canvas,
    src: CharSequence,
    start: Int,
    end: Int,
    x: Float,
    baselineY: Float,
    basePaint: TextPaint,
    runs: List<BakeFontRun>,
) {
    val rp = runPaint ?: TextPaint(basePaint).also { runPaint = it }
    rp.set(basePaint)
    var curX = x
    forEachDrawnPart(src, start, end, runs) { from, to, typeface ->
        rp.typeface = typeface
        canvas.drawText(src, from, to, curX, baselineY, rp)
        curX += rp.getRunAdvance(src, from, to, from, to, false, to)
    }
}
