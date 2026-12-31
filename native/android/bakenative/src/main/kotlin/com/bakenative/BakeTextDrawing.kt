package com.bakenative

import android.annotation.SuppressLint
import android.graphics.Canvas
import android.graphics.Paint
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
    layoutCutAtLetter = false
    val sl = styledText?.let { styledLayout(it, widthPx) } ?: plainLayout(widthUnits)
    staticLayout = sl
    layoutWidthPx = widthUnits
    layoutDirty = false
    return sl
}

/** A paragraph of several styles whose own line fragments cannot be drawn. */
@SuppressLint("WrongConstant") // The constant of Layout has the same value in every version.
private fun BakeText.styledLayout(styled: CharSequence, widthPx: Float): StaticLayout {
    val desired = Layout.getDesiredWidth(styled, paint)
    val whole = staysWhole(desired, BakeTextLineBreaker.widthUnits(widthPx.toDouble()))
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
        // Without it, `setMaxLines` keeps the lines after the clamp.
        if (textOverflow != 0 || clampLines() > 1) builder.setEllipsize(TextUtils.TruncateAt.END)
    }
    return builder.build()
}

private fun BakeText.directionHeuristic() =
    if (textDirection == 1) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR

private fun BakeText.clampLines(): Int = if (maxLines > 0) maxLines else if (textOverflow != 0) 1 else 0

/**
 * True when only the text's own line breaks end its lines: one line in any box, a box that the core made
 * for unbroken lines, or a text that fits. The core measures without the spacing and adds it. With spacing
 * Android draws no ligatures, so the drawn text can be wider than the core's (#611).
 */
private fun BakeText.staysWhole(widestPx: Float, widthUnits: Int): Boolean =
    (maxLines == 1 && textOverflow == 0) || unbroken ||
        BakeTextLineBreaker.staysWhole(widestPx, widthUnits)

@SuppressLint("WrongConstant") // The constant of Layout has the same value in every version.
private fun BakeText.plainLayout(widthUnits: Int): StaticLayout {
    val runs = resolvedRuns
    val fm = paint.fontMetrics
    val cutsAtLetter = cutsAtLetter(textOverflow)
    val widestPx = if (cutsAtLetter && directMeasuredWidthPx == widthUnits && measuredDirectW >= 0f) measuredDirectW
    else BakeTextLineBreaker.widestLinePx(textValue, paint, runs, measuredLines)
    val whole = staysWhole(widestPx, widthUnits)
    val atLetter = cutsAtLetter && !whole
    // Lines drawn by the layout are cut out one by one, so they must not lie over each other.
    val extra = (lineHeightPx - (fm.descent - fm.ascent)).coerceAtLeast(0f) * BakeTextLineBreaker.LAYOUT_SCALE
    fun buildLayout(src: CharSequence, limitLines: Int, unbroken: Boolean = whole): StaticLayout =
        BakeTextLineBreaker.breakLines(
            if (lastLetterSpacingPx == 0f) src else withoutSpacingAtBreaks(src), paint, widthUnits, unbroken,
        ) {
            setTextDirection(directionHeuristic())
            setLineSpacing(extra, 1f)
            if (textAlign == 3 && !atLetter) setJustificationMode(Layout.JUSTIFICATION_MODE_INTER_WORD)
            if (limitLines > 0) setMaxLines(limitLines)
        }
    val clampLines = clampLines()
    val layoutText = BakeTextLineBreaker.lineText(textValue, runs)
    val lineRuns = runs?.let { BakeTextLineBreaker.lineRuns(textValue, layoutText, it) }
    layoutRuns = lineRuns
    val layoutSource = if (lineRuns != null) BakeFontRegistry.toSpannable(layoutText, lineRuns) else layoutText
    val sign = signOf(textOverflow)
    if (sign == null && clampLines <= 1) return buildLayout(layoutSource, clampLines)
    // Under a clamp the lines are broken first, and the last one that is left gets the sign, as in Chromium. A text
    // that is cut at a letter is one line and has no such breaks.
    val unclamped = if (atLetter) null else buildLayout(layoutSource, 0)
    if (unclamped != null && unclamped.lineCount <= clampLines) return unclamped
    val lineStart = unclamped?.getLineStart(clampLines - 1) ?: 0
    val lineEnd = unclamped?.getLineEnd(clampLines - 1) ?: layoutText.length
    if (sign == null) {
        // `setMaxLines` alone keeps the lines after the clamp.
        var end = lineEnd
        while (end > lineStart && (layoutText[end - 1] == '\n' || layoutText[end - 1] == '\r')) end--
        return buildLayout(layoutSource.subSequence(0, end), clampLines)
    }
    val prefix = layoutText.substring(0, lineStart)
    // No line ends inside the last one, and an added character in it would take room and let the sign go to a line
    // of its own.
    var last = withoutLineBreakMarks(layoutText, lineStart, lineEnd).trimEnd('\n', '\r')
    val clampedRuns = lineRuns?.let { BakeTextLineBreaker.runsWithoutBreaks(layoutText, lineStart, it) }
    val signFace = signTypeface(sign, fontFamilies, if (lastWeight > 0) lastWeight else 400, lastItalic, fontSynthesis)
    // The letters and the sign at the size the lines are broken at. Chromium rounds each up to a step of 1/64 px.
    BakeTextLineBreaker.atLayoutSize(paint) {
        val limit = widthUnits - ceil(signAdvance(sign, signFace))
        if (atLetter) {
            // The letter whose end is nearest to the limit, when all of the text runs one way in the first font.
            val guess = paint.getOffsetForAdvance(last, 0, last.length, 0, last.length, false, limit)
            last = last.substring(0, lettersThatFit(last, guess) { end ->
                val advance = if (clampedRuns == null) paint.drawnAdvance(last, 0, end)
                else measureMixedRunsAdvance(last, 0, end, clampedRuns)
                ceil(advance) <= limit
            })
        } else {
            while (last.isNotEmpty()) {
                if (ceil(paint.drawnAdvance(last, 0, last.length)) <= limit) break
                last = BakeTextLayoutMath.dropLastCodePoint(last)
            }
        }
    }
    fun clamped(): StaticLayout {
        val clampedText = "$prefix$last$sign"
        val signRuns = runsWithSign(clampedRuns, prefix.length + last.length, sign, signFace)
        layoutRuns = signRuns
        val source = if (signRuns != null) BakeFontRegistry.toSpannable(clampedText, signRuns) else clampedText
        val layout = buildLayout(source, clampLines)
        // The letters were chosen to fit with the sign. Only a first letter that does not fit still needs a wider layout.
        return if (atLetter && layout.lineCount > 1) buildLayout(source, clampLines, unbroken = true) else layout
    }
    layoutCutAtLetter = atLetter
    // `paint` measures one font; with several, the sign can still wrap onto a line of its own.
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
    // A box without width still shows its text: only `overflow` cuts it off.
    if (h <= 0f) return
    val activeOv = effectsOverlay?.takeIf { it.isActive }
    val opacityLayer = if (activeOv != null && visualOpacity > 0f && visualOpacity < 1f) {
        canvas.saveLayerAlpha(
            min(-activeOv.outsetLeftPx, inlineTextLeftPx()),
            -activeOv.outsetTopPx,
            max(w + activeOv.outsetRightPx, inlineTextRightPx()),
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
                measuredDirectW = -1f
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
    drawTextDecorations(canvas, drawX, measuredDirectW, baselineY, ascentPx)
    if (save >= 0) canvas.restoreToCount(save)
}

private fun BakeText.drawMultiLineLayout(
    canvas: Canvas,
    w: Float,
    h: Float,
    contentW: Float,
) {
    val sl = ensureLayout(contentW)
    val align = if (layoutCutAtLetter) 0 else textAlign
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
    } else if (textDirection == 0 && align != 3 && (runs == null || !sl.hasRunFromRightToLeft(runs))) {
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
                align == 0 && !hasDecoration -> 0f
                runs != null && lastLetterSpacingPx != 0f -> {
                    measureMixedRunsAdvance(src, start, sl.getLineVisibleEnd(i), runs)
                }
                // Measured now, with the paint back at its size in device pixels.
                lastLetterSpacingPx == 0f -> sl.getLineMax(i)
                hasBreaks -> {
                    // As it is drawn: the paint adds its spacing to an added character too.
                    val shown = withoutLineBreakMarks(src, start, sl.getLineVisibleEnd(i))
                    paint.drawnAdvance(shown, 0, shown.length)
                }
                else -> paint.drawnAdvance(src, start, sl.getLineVisibleEnd(i))
            }
            val lineX = lineOrigin(if (align == 0) 0f else advance, align)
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
                drawTextDecorations(canvas, lineX, advance, baselineY, ascentPx)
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
                val lineDx = BakeTextLayoutMath.computeRtlLineDx(textDirection, align, contentW, lineLeft, lineRight)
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
                    ascentPx = ascentPx,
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

private fun BakeText.lineOrigin(advance: Float, align: Int = textAlign): Float =
    BakeTextLayoutMath.computeLineOrigin(
        insetLeftPx = insetLeftPx,
        width = contentWidthPx(),
        advance = advance,
        textAlign = align,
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
    forEachDrawnPart(src, start, end, runs) { from, to, run ->
        rp.typeface = run.typeface
        rp.letterSpacing = if (run.spaced) paint.letterSpacing else 0f
        total += rp.drawnAdvance(src, from, to)
    }
    return total
}

/** The parts of a line in one font each, without the characters that are only there to break lines. */
private inline fun forEachDrawnPart(
    src: CharSequence,
    start: Int,
    end: Int,
    runs: List<BakeFontRun>,
    part: (from: Int, to: Int, run: BakeFontRun) -> Unit,
) {
    for (run in runs) {
        var from = max(start, run.start)
        val runEnd = min(end, run.end)
        while (from < runEnd) {
            val to = nextLineBreakMark(src, from, runEnd)
            if (to > from) part(from, to, run)
            from = to + 1
        }
    }
}

private fun BakeText.drawTextDecorations(
    canvas: Canvas,
    lineX: Float,
    lineWidth: Float,
    baselineY: Float,
    ascentPx: Float,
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
    val lines = BakeDecorationLines.rule.lines(baselineY, paint.textSize, ascentPx, underlineOffsetDp, density)
    val thickness = BakeDecorationLines.thickness(lines)
    if ((active and 1) != 0) {
        val top = BakeDecorationLines.underlineTop(lines)
        canvas.drawRect(x, top, x + lineWidth, top + thickness, decorationPaint)
    }
    if ((active and 2) != 0) {
        val top = BakeDecorationLines.lineThroughTop(lines)
        canvas.drawRect(x, top, x + lineWidth, top + thickness, decorationPaint)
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
    forEachDrawnPart(src, start, end, runs) { from, to, run ->
        rp.typeface = run.typeface
        rp.letterSpacing = if (run.spaced) basePaint.letterSpacing else 0f
        canvas.drawText(src, from, to, curX, baselineY, rp)
        curX += rp.drawnAdvance(src, from, to)
    }
}
