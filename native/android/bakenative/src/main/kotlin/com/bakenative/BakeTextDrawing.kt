package com.bakenative

import android.graphics.Canvas
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.TextUtils
import com.bakenative.newer.Text29
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

internal fun BakeText.ensureLayout(availW: Int): StaticLayout {
    val existing = staticLayout
    if (!layoutDirty && existing != null && layoutWidthPx == availW) return existing
    val align = when (textAlign) {
        1 -> Layout.Alignment.ALIGN_CENTER
        2 -> Layout.Alignment.ALIGN_OPPOSITE
        else -> Layout.Alignment.ALIGN_NORMAL
    }
    val runs = resolvedRuns
    val styled = styledText
    val desiredSource: CharSequence = styled ?: if (runs != null && runs.size > 1) {
        BakeFontRegistry.toSpannable(textValue, runs)
    } else {
        textValue
    }
    // Layout.getDesiredWidth takes the direction from the first letter, not from the paragraph.
    val desired = if (styled == null && mayNeedBidi(textValue)) {
        widestBidiLine(paint, textValue, textDirection == 1, runs?.takeIf { it.size > 1 })
    } else {
        Layout.getDesiredWidth(desiredSource, paint)
    }
    val desiredW = ceil(desired.toDouble()).toInt()
    val tolPx = (3f * resources.displayMetrics.density).roundToInt().coerceAtLeast(2)
    val contentH = (height - insetTopPx - insetBottomPx).coerceAtLeast(0f)
    val fmSingle = paint.fontMetrics
    val singleLineH = if (lineHeightPx > 0f) lineHeightPx else (fmSingle.descent - fmSingle.ascent).coerceAtLeast(1f)
    val singleLineBox = contentH > 0f && contentH < singleLineH * 1.5f
    val effW = BakeTextLayoutMath.computeEffectiveLayoutWidth(
        availW = availW,
        desiredW = desiredW,
        tolPx = tolPx,
        maxLines = maxLines,
        textOverflow = textOverflow,
        singleLineBox = singleLineBox,
        hasSpaces = textValue.contains(' '),
    )
    fun buildLayout(src: CharSequence, limitLines: Int, ellipsizeEnd: Boolean): StaticLayout {
        val b = StaticLayout.Builder.obtain(src, 0, src.length, paint, effW)
            .setAlignment(align)
            .setIncludePad(false)
            .setTextDirection(if (textDirection == 1) TextDirectionHeuristics.RTL else TextDirectionHeuristics.LTR)
        if (styled == null && lineHeightPx > 0f) {
            val fm = paint.fontMetrics
            val naturalLineH = (fm.descent - fm.ascent).coerceAtLeast(1f)
            // Keep non-negative spacing when StaticLayout will be drawn line-by-line (RTL /
            // justify) so adjacent lines never overlap inside each line's clip strip.
            val extra = if (textDirection == 1 || textAlign == 3) {
                (lineHeightPx - naturalLineH).coerceAtLeast(0f)
            } else {
                lineHeightPx - naturalLineH
            }
            b.setLineSpacing(extra, 1f)
        }
        if (textAlign == 3) {
            b.setJustificationMode(Layout.JUSTIFICATION_MODE_INTER_WORD)
        }
        if (limitLines > 0) {
            b.setMaxLines(limitLines)
            if (ellipsizeEnd) {
                b.setEllipsize(TextUtils.TruncateAt.END)
            }
        }
        return b.build()
    }
    val clampLines = if (maxLines > 0) maxLines else if (textOverflow == 1) 1 else 0
    val layoutText = if (styled != null || (runs != null && runs.size > 1)) textValue else withExplicitHyphenBreaks(textValue)
    val layoutSource = if (layoutText === textValue) desiredSource else layoutText
    val sl = if (styled != null) {
        buildLayout(styled, clampLines, textOverflow == 1)
    } else if (clampLines > 0 && textOverflow == 1) {
        // Wrap at word boundaries first, then clamp to `clampLines` with a trailing `…`,
        // matching Chromium `-webkit-line-clamp` (and GPUI `wrap_text_lines`).
        val unclamped = buildLayout(layoutSource, 0, false)
        if (unclamped.lineCount <= clampLines) {
            unclamped
        } else {
            val lineStart = unclamped.getLineStart(clampLines - 1)
            val lineEnd = unclamped.getLineEnd(clampLines - 1)
            val prefix = layoutText.substring(0, lineStart)
            var last = layoutText.substring(lineStart, lineEnd).trimEnd('\n', '\r')
            val limitW = effW.toFloat()
            val rtl = textDirection == 1
            while (last.isNotEmpty()) {
                val candidate = "$last…"
                val adv = if (mayNeedBidi(candidate)) {
                    bidiAdvance(paint, candidate, 0, candidate.length, rtl)
                } else {
                    paint.getRunAdvance(candidate, 0, candidate.length, 0, candidate.length, rtl, candidate.length)
                }
                if (adv <= limitW) break
                last = BakeTextLayoutMath.dropLastCodePoint(last)
            }
            val clampedText = "$prefix$last…"
            val clampedSource: CharSequence = if (runs != null && runs.size > 1) {
                BakeFontRegistry.toSpannable(clampedText, runs)
            } else {
                clampedText
            }
            buildLayout(clampedSource, clampLines, false)
        }
    } else {
        buildLayout(layoutSource, clampLines, false)
    }
    staticLayout = sl
    visualLines = if (styled == null && textDirection == 0 && textAlign != 3 && mayNeedBidi(sl.text)) {
        val levels = BakeLevels(sl.text.toString())
        val fonts = runs?.takeIf { it.size > 1 } ?: listOf(BakeFontRun(0, sl.text.length, paint.typeface))
        Array(sl.lineCount) { visualRuns(levels, sl.getLineStart(it), drawnLineEnd(sl, it), fonts) }
    } else {
        null
    }
    layoutWidthPx = availW
    layoutDirty = false
    return sl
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
    if (textValue.isNotEmpty()) {
        val contentW = max(1, (w - insetLeftPx - insetRightPx).roundToInt())
        val contentH = (h - insetTopPx - insetBottomPx).coerceAtLeast(0f)
        refreshFontIfNeeded()
        val runs = resolvedRuns
        val hasMixedRuns = styledText != null || (runs != null && runs.size > 1)
        if (directMeasuredWidthPx != contentW) {
            directLine = null
            directVisual = null
            directMeasuredWidthPx = contentW
            if (!hasMixedRuns && textDirection == 0 && textAlign != 3 && textValue.indexOf('\n') < 0 && textValue.indexOf('\r') < 0) {
                // measureText rounds up to a whole pixel, shifting aligned text.
                val end = textValue.length
                val shaped = measuredLines?.line(textValue, paint)
                val visual = if (mayNeedBidi(textValue)) {
                    visualRuns(BakeLevels(textValue), 0, end, listOf(BakeFontRun(0, end, paint.typeface)))
                } else {
                    null
                }
                val tw = if (visual != null) {
                    visualAdvance(textValue, end, visual)
                } else if (Build.VERSION.SDK_INT >= 29 && shaped != null) {
                    Text29.width(shaped, end)
                } else {
                    paint.getRunAdvance(textValue, 0, end, 0, end, false, end)
                }
                val tolPx = (3f * density).roundToInt().coerceAtLeast(2)
                measuredDirectW = tw
                canUseDirectSingleLine = tw <= contentW + tolPx || (maxLines == 1 && textOverflow == 0)
                if (canUseDirectSingleLine) {
                    directLine = shaped
                    directVisual = visual
                }
            } else {
                canUseDirectSingleLine = false
            }
        }
        if (canUseDirectSingleLine) {
            drawDirectSingleLine(canvas, w, h, contentW, contentH)
            if (!hasEffects) box.drawBorder(canvas, w, h)
            return
        }
        drawMultiLineLayout(canvas, w, h, contentW, contentH, runs, hasMixedRuns)
    }
    if (!hasEffects) box.drawBorder(canvas, w, h)
}

private fun BakeText.drawDirectSingleLine(
    canvas: Canvas,
    w: Float,
    h: Float,
    contentW: Int,
    contentH: Float,
) {
    val fm = paint.fontMetrics
    // Chromium's content area: ascent and descent each rounded to a device pixel.
    val ascentPx = round(-fm.ascent)
    val textH = (ascentPx + round(fm.descent)).coerceAtLeast(1f)
    // One line in its line box; in a taller box (the core centres a single line), the
    // content box is that line's box.
    val lineBoxH = if (lineHeightPx > 0f && contentH <= lineHeightPx) lineHeightPx else contentH
    val baselineY = chromiumBaseline(insetTopPx, lineBoxH, ascentPx, textH)
    val drawX = lineOrigin(contentW, measuredDirectW)
    val save = if (box.overflowClip) canvas.save() else -1
    if (save >= 0) canvas.clipRect(insetLeftPx, insetTopPx, w - insetRightPx, h - insetBottomPx)
    val line = directLine
    val visual = directVisual
    val end = textValue.length
    drawTextWithShadows(canvas) { c, p, ox, oy ->
        if (visual != null) {
            drawVisualRuns(c, textValue, visual, drawX + ox, baselineY + oy, p)
        } else if (Build.VERSION.SDK_INT >= 29 && line != null) {
            Text29.draw(c, line, end, drawX + ox, baselineY + oy, p)
        } else {
            c.drawText(textValue, drawX + ox, baselineY + oy, p)
        }
    }
    drawTextDecorations(canvas, drawX, measuredDirectW, baselineY)
    if (save >= 0) canvas.restoreToCount(save)
}

private fun BakeText.drawMultiLineLayout(
    canvas: Canvas,
    w: Float,
    h: Float,
    contentW: Int,
    contentH: Float,
    runs: List<BakeFontRun>?,
    hasMixedRuns: Boolean,
) {
    val sl = ensureLayout(contentW)
    val save = canvas.save()
    if (box.overflowClip) {
        canvas.clipRect(insetLeftPx, insetTopPx, w - insetRightPx, h - insetBottomPx)
    }
    val fm = paint.fontMetrics
    val ascentPx = round(-fm.ascent)
    val textH = (ascentPx + round(fm.descent)).coerceAtLeast(1f)
    val lineStep = if (lineHeightPx > 0f) lineHeightPx else textH
    if (styledText != null) {
        canvas.translate(insetLeftPx, insetTopPx)
        sl.draw(canvas)
    } else if (textDirection == 0 && textAlign != 3) {
        val src = sl.text
        for (i in 0 until sl.lineCount) {
            val start = sl.getLineStart(i)
            val end = drawnLineEnd(sl, i)
            val visual = visualLines?.get(i)
            val lineBox = BakeTextLayoutMath.computeLineBox(i, sl.lineCount, insetTopPx, contentH, lineStep)
            val baselineY = chromiumBaseline(lineBox.top, lineBox.height, ascentPx, textH)
            val hasDecoration = (lastTextDecoration and 3) != 0
            val advance = when {
                textAlign == 0 && !hasDecoration -> 0f
                visual != null && lastLetterSpacingPx != 0f -> visualAdvance(src, sl.getLineVisibleEnd(i), visual)
                hasMixedRuns && runs != null && lastLetterSpacingPx != 0f -> {
                    measureMixedRunsAdvance(src, start, sl.getLineVisibleEnd(i), runs)
                }
                lastLetterSpacingPx == 0f -> sl.getLineMax(i)
                else -> {
                    val visibleEnd = sl.getLineVisibleEnd(i)
                    paint.getRunAdvance(src, start, visibleEnd, start, visibleEnd, false, visibleEnd)
                }
            }
            val lineX = lineOrigin(contentW, if (textAlign == 0) 0f else advance)
            if (visual != null) {
                // Canvas.drawText takes the direction from the first letter, not from the paragraph.
                drawTextWithShadows(canvas) { c, p, ox, oy ->
                    drawVisualRuns(c, src, visual, lineX + ox, baselineY + oy, p)
                }
            } else if (hasMixedRuns && runs != null) {
                drawTextWithShadows(canvas) { c, p, ox, oy ->
                    drawMixedRunsSegment(c, src, start, end, lineX + ox, baselineY + oy, p, runs)
                }
            } else if (src.indexOf('\u200B', start).let { it in start until end }) {
                val cleaned = src.substring(start, end).replace("\u200B", "")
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
        // RTL / justified text uses StaticLayout for full UAX #9 BiDi reordering, Arabic
        // shaping, and inter-word justification, while placing each line at its exact
        // Chromium baseline (`lineStep`) and subpixel horizontal alignment inside contentWF.
        val contentWF = (w - insetLeftPx - insetRightPx).coerceAtLeast(0f)
        for (i in 0 until sl.lineCount) {
            val lineBox = BakeTextLayoutMath.computeLineBox(i, sl.lineCount, insetTopPx, contentH, lineStep)
            val targetBaseline = chromiumBaseline(lineBox.top, lineBox.height, ascentPx, textH)
            val lineDy = targetBaseline - sl.getLineBaseline(i).toFloat()
            val lineDx = BakeTextLayoutMath.computeRtlLineDx(
                textDirection = textDirection,
                textAlign = textAlign,
                contentWF = contentWF,
                lineLeft = sl.getLineLeft(i),
                lineRight = sl.getLineRight(i),
            )
            val lineSave = canvas.save()
            canvas.translate(insetLeftPx + lineDx, lineDy)
            if (sl.lineCount > 1) {
                val clipTop = if (i == 0) -10000f else sl.getLineTop(i).toFloat()
                val clipBottom = if (i == sl.lineCount - 1) 10000f else sl.getLineBottom(i).toFloat()
                canvas.clipRect(-10000f, clipTop, 10000f, clipBottom)
            }
            val wantUl = (lastTextDecoration and 1) != 0
            val wantSt = (lastTextDecoration and 2) != 0
            paint.isUnderlineText = false
            paint.isStrikeThruText = wantSt
            try {
                sl.draw(canvas)
            } finally {
                paint.isUnderlineText = false
                paint.isStrikeThruText = false
            }
            canvas.restoreToCount(lineSave)
            if (wantUl) {
                val lineLeft = sl.getLineLeft(i)
                val lineW = sl.getLineRight(i) - lineLeft
                drawTextDecorations(
                    canvas = canvas,
                    lineX = insetLeftPx + lineDx + lineLeft,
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

private fun BakeText.lineOrigin(width: Int, advance: Float): Float =
    BakeTextLayoutMath.computeLineOrigin(
        insetLeftPx = insetLeftPx,
        width = width,
        advance = advance,
        textAlign = textAlign,
        noWrap = maxLines == 1 && textOverflow == 0,
        letterSpacingPx = lastLetterSpacingPx,
        adjustPreApi35Tracking = Build.VERSION.SDK_INT < 35,
    )

/** Where the characters of a line end, without its line break. */
private fun drawnLineEnd(layout: StaticLayout, line: Int): Int {
    val text = layout.text
    val start = layout.getLineStart(line)
    var end = layout.getLineEnd(line)
    while (end > start && (text[end - 1] == '\n' || text[end - 1] == '\r')) end--
    return end
}

/** The width of the parts [visual] of a line up to [end]. */
private fun BakeText.visualAdvance(src: CharSequence, end: Int, visual: List<BakeVisualRun>): Float {
    val rp = runPaint ?: TextPaint(paint).also { runPaint = it }
    rp.set(paint)
    var total = 0f
    for (run in visual) {
        val to = min(end, run.end)
        if (to <= run.start) continue
        rp.typeface = run.typeface
        total += rp.getRunAdvance(src, run.start, to, run.start, to, run.rtl, to)
    }
    return total
}

private fun BakeText.drawVisualRuns(
    canvas: Canvas,
    src: CharSequence,
    visual: List<BakeVisualRun>,
    x: Float,
    baselineY: Float,
    basePaint: TextPaint,
) {
    val rp = runPaint ?: TextPaint(basePaint).also { runPaint = it }
    rp.set(basePaint)
    var curX = x
    for (run in visual) {
        rp.typeface = run.typeface
        canvas.drawTextRun(src, run.start, run.end, run.start, run.end, curX, baselineY, run.rtl, rp)
        curX += rp.getRunAdvance(src, run.start, run.end, run.start, run.end, run.rtl, run.end)
    }
}

private fun BakeText.measureMixedRunsAdvance(
    src: CharSequence,
    start: Int,
    end: Int,
    runs: List<BakeFontRun>,
): Float {
    val rp = runPaint ?: TextPaint(paint).also { runPaint = it }
    rp.set(paint)
    var total = 0f
    for (run in runs) {
        val rs = max(start, run.start)
        val re = min(end, run.end)
        if (re <= rs) continue
        rp.typeface = run.typeface
        total += rp.getRunAdvance(src, rs, re, rs, re, false, re)
    }
    return total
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
    for (run in runs) {
        val rs = max(start, run.start)
        val re = min(end, run.end)
        if (re <= rs) continue
        rp.typeface = run.typeface
        canvas.drawText(src, rs, re, curX, baselineY, rp)
        curX += rp.getRunAdvance(src, rs, re, rs, re, false, re)
    }
}
