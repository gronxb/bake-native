package com.bakenative

import android.graphics.Canvas
import android.os.Build
import android.text.TextPaint
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/** Unpack a 16-bit 1/64 px LayoutUnit back to logical dp/px. */
internal fun unpackLayoutUnit(units: Int): Float = (units and 0xFFFF).toFloat() / 64f

/** Multiply an ARGB color's alpha channel by `opacity` in `[0, 1]`. */
internal fun scaleInlineAlpha(argb: Int, opacity: Float): Int {
    if (opacity >= 0.999f) return argb
    val a = (((argb ushr 24) and 0xFF) * opacity).roundToInt().coerceIn(0, 255)
    return (a shl 24) or (argb and 0x00FF_FFFF)
}

/** Pure text extraction for a fragment (`"…"` when core emitted an ellipsis fragment). */
internal fun sliceInlineFragmentText(text: String, utf16Start: Int, utf16End: Int, isEllipsis: Boolean): String {
    if (isEllipsis) return "…"
    if (utf16Start < 0 || utf16End <= utf16Start || utf16End > text.length) return ""
    return text.substring(utf16Start, utf16End)
}

/** Decoded `INLINE_BOX` (tag 11) + optional `INLINE_BOX_BORDER` (tag 13) in logical dp. */
internal data class BakeInlineBoxPaint(
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val bgArgb: Int,
    val borderColorTop: Int,
    val borderColorRight: Int,
    val borderColorBottom: Int,
    val borderColorLeft: Int,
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
    val isEllipsis: Boolean,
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

/** Pre-configured shared `BakeBoxVisual` cached outside `onDraw` for zero-alloc draws. */
internal class PreparedInlineBox(
    val visual: BakeBoxVisual,
    val xPx: Float,
    val yPx: Float,
    val wPx: Float,
    val hPx: Float,
)

/** Pre-sliced, pre-resolved text fragment cached outside `onDraw` for zero-alloc draws. */
internal class PreparedInlineFragment(
    val text: String,
    val paint: TextPaint,
    val fontRuns: List<BakeFontRun>?,
    val xPx: Float,
    val baselinePx: Float,
    val widthPx: Float,
    val rtl: Boolean,
    val argb: Int,
    val hasUnderline: Boolean,
    val underlineTopPx: Float,
    val underlineBottomPx: Float,
    val hasStrike: Boolean,
    val strikeTopPx: Float,
    val strikeBottomPx: Float,
)

/** Pure outsets (dp) where inline boxes extend past paragraph bounds (e.g. tall padded pills). */
internal data class InlineBoxOverflowOutsets(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
)

internal fun computeInlineBoxOverflowOutsets(
    boxes: List<BakeInlineBoxPaint>,
    widthDp: Float,
    heightDp: Float,
): InlineBoxOverflowOutsets {
    var l = 0f
    var t = 0f
    var r = 0f
    var b = 0f
    for (i in boxes.indices) {
        val bx = boxes[i]
        if (bx.w <= 0f || bx.h <= 0f || bx.opacity <= 0.001f) continue
        if (bx.x < 0f) l = max(l, ceil(-bx.x))
        if (bx.y < 0f) t = max(t, ceil(-bx.y))
        if (bx.x + bx.w > widthDp) r = max(r, ceil(bx.x + bx.w - widthDp))
        if (bx.y + bx.h > heightDp) b = max(b, ceil(bx.y + bx.h - heightDp))
    }
    return InlineBoxOverflowOutsets(l, t, r, b)
}

/**
 * Independent box vs text dirty-state tracker (`fontGeneration` is `Long`).
 * Ensures box-only visual changes (e.g. background/border animations) rebuild ONLY boxes
 * and never re-shape text fragments.
 */
internal class InlineCacheTracker {
    var boxesDirty: Boolean = false
        private set
    var textDirty: Boolean = false
        private set
    var fontGeneration: Long = -1L
        private set
    var boxPrepareCount: Int = 0
        private set
    var textPrepareCount: Int = 0
        private set

    fun onPaintUpdated(boxesChanged: Boolean, fragmentsChanged: Boolean, hasInlinePaint: Boolean) {
        if (!hasInlinePaint) {
            boxesDirty = false
            textDirty = false
            return
        }
        if (boxesChanged) boxesDirty = true
        if (fragmentsChanged) textDirty = true
    }

    fun markTextDirty(hasInlinePaint: Boolean) {
        if (hasInlinePaint) textDirty = true
    }

    fun consumeBoxesDirty(): Boolean {
        if (!boxesDirty) return false
        boxesDirty = false
        boxPrepareCount++
        return true
    }

    fun consumeTextDirty(currentFontGen: Long): Boolean {
        if (!textDirty && fontGeneration == currentFontGen) return false
        textDirty = false
        fontGeneration = currentFontGen
        textPrepareCount++
        return true
    }
}

internal fun BakeText.invalidateInlineTextCache() {
    inlineCache.markTextDirty(hasInlinePaint)
}

internal fun BakeText.applyInlinePaint(
    boxes: List<BakeInlineBoxPaint>,
    fragments: List<BakeInlineTextFragment>,
) {
    val nextBoxes = if (boxes.isEmpty()) emptyList() else ArrayList(boxes)
    val nextFragments = if (fragments.isEmpty()) emptyList() else ArrayList(fragments)
    val boxesChanged = inlineBoxes != nextBoxes
    val fragmentsChanged = inlineFragments != nextFragments
    if (!boxesChanged && !fragmentsChanged) return
    if (boxesChanged) inlineBoxes = nextBoxes
    if (fragmentsChanged) inlineFragments = nextFragments
    if (!hasInlinePaint) {
        inlineRuns = emptyList()
        preparedInlineBoxes = emptyList()
        preparedInlineFragments = emptyList()
    }
    inlineCache.onPaintUpdated(boxesChanged, fragmentsChanged, hasInlinePaint)
    invalidate()
}

internal fun BakeText.applyInlineRuns(runs: List<BakeInlineRun>) {
    if (inlineRuns == runs) return
    inlineRuns = runs
    inlineCache.markTextDirty(hasInlinePaint)
    invalidate()
}

internal fun BakeText.ensureInlineBoxCache() {
    if (!inlineCache.consumeBoxesDirty()) return
    val d = density
    if (inlineBoxes.isEmpty()) {
        preparedInlineBoxes = emptyList()
        return
    }
    val next = ArrayList<PreparedInlineBox>(inlineBoxes.size)
    for (i in inlineBoxes.indices) {
        val box = inlineBoxes[i]
        if (box.w <= 0f || box.h <= 0f || box.opacity <= 0.001f) continue
        val visual = BakeBoxVisual()
        visual.applyInlineBox(box, d)
        if (visual.hasDrawableContent) {
            next.add(PreparedInlineBox(visual, box.x * d, box.y * d, box.w * d, box.h * d))
        }
    }
    preparedInlineBoxes = next
}

internal fun BakeText.ensureInlineTextCache() {
    val gen: Long = BakeTextLines.fontGeneration
    if (!inlineCache.consumeTextDirty(gen)) return

    val d = density
    // Defense in depth: if a single-run paragraph gains an inline box on identical text before
    // `applyInlineRuns` arrives, synthesize the run from BakeText's retained text + style.
    val activeRuns: List<BakeInlineRun> =
        if (inlineRuns.isEmpty() && inlineFragments.isNotEmpty() && textValue.isNotEmpty()) {
            listOf(
                BakeInlineRun(
                    text = textValue,
                    fontFamily = "",
                    argb = lastArgb,
                    fontSizeDp = if (lastFontSizePx > 0f) lastFontSizePx / d else paint.textSize / d,
                    weight = if (lastWeight > 0) lastWeight else 400,
                    italic = lastItalic,
                    textDecoration = lastTextDecoration.coerceAtLeast(0),
                    letterSpacingDp = if (lastLetterSpacingPx.isFinite()) lastLetterSpacingPx / d else 0f,
                    lineHeightDp = if (lineHeightPx > 0f) lineHeightPx / d else 0f,
                ),
            )
        } else {
            inlineRuns
        }

    if (inlineFragments.isEmpty() || activeRuns.isEmpty()) {
        preparedInlineFragments = emptyList()
        return
    }
    val numericFeatures = fontFeatureSettingsForNumeric(fontVariantNumeric)
    val explicitUnderline = underlineOffsetDp.takeIf { it.isFinite() }
    val nextFrags = ArrayList<PreparedInlineFragment>(inlineFragments.size)
    for (i in inlineFragments.indices) {
        val frag = inlineFragments[i]
        if (frag.runIndex !in activeRuns.indices) continue
        val run = activeRuns[frag.runIndex]
        val slice = sliceInlineFragmentText(run.text, frag.utf16Start, frag.utf16End, frag.isEllipsis)
        if (slice.isEmpty()) continue
        val families = if (run.fontFamily.isNotEmpty()) parseCssFamilyList(run.fontFamily) else fontFamilies
        val resolved = BakeFontRegistry.resolve(families, run.weight, run.italic, fontSynthesis, slice)
        val fp = TextPaint(paint)
        fp.shader = null
        fp.color = run.argb
        fp.textSize = run.fontSizeDp * d
        fp.letterSpacing = if (!frag.isEllipsis && run.fontSizeDp > 0f) run.letterSpacingDp / run.fontSizeDp else 0f
        fp.fontFeatureSettings = numericFeatures
        fp.typeface = resolved?.primaryTypeface
            ?: BakeTypefaceCache.getForText(slice, run.weight, run.italic, fontSynthesis)
        val fontRuns = resolved?.runs?.takeIf { it.size > 1 }
        val drawX = frag.x * d
        val baselineY = frag.baseline * d
        val fragW = frag.w * d
        val deco = if (frag.isEllipsis) 0 else (run.textDecoration and 3)
        val hasUl = (deco and 1) != 0 && fragW > 0.5f
        val hasSt = (deco and 2) != 0 && fragW > 0.5f
        var ulTop = 0f
        var ulBot = 0f
        if (hasUl) {
            val ul = computeUnderlineRectPx(
                baselinePx = baselineY,
                fontSizePx = fp.textSize,
                explicitOffsetCssPx = explicitUnderline,
                density = d,
            )
            ulTop = ul.topPx
            ulBot = ul.topPx + ul.heightPx
        }
        var stTop = 0f
        var stBot = 0f
        if (hasSt) {
            val metrics = BakeTextLayoutMath.computeDecorationMetrics(
                baselineY = baselineY,
                textSizePx = fp.textSize,
                underlinePosPx = if (Build.VERSION.SDK_INT >= 29) fp.underlinePosition else 0f,
                underlineThickPx = if (Build.VERSION.SDK_INT >= 29) fp.underlineThickness else 0f,
                strikePosPx = if (Build.VERSION.SDK_INT >= 29) fp.strikeThruPosition else 0f,
                strikeThickPx = if (Build.VERSION.SDK_INT >= 29) fp.strikeThruThickness else 0f,
            )
            stTop = metrics.strikeTop
            stBot = metrics.strikeTop + metrics.strikeThickness
        }
        nextFrags.add(
            PreparedInlineFragment(
                text = slice,
                paint = fp,
                fontRuns = fontRuns,
                xPx = drawX,
                baselinePx = baselineY,
                widthPx = fragW,
                rtl = frag.rtl,
                argb = run.argb,
                hasUnderline = hasUl,
                underlineTopPx = ulTop,
                underlineBottomPx = ulBot,
                hasStrike = hasSt,
                strikeTopPx = stTop,
                strikeBottomPx = stBot,
            ),
        )
    }
    preparedInlineFragments = nextFrags
}

internal fun BakeText.drawInlineBoxes(canvas: Canvas) {
    ensureInlineBoxCache()
    val boxes = preparedInlineBoxes
    for (i in boxes.indices) {
        val bx = boxes[i]
        val save = canvas.save()
        canvas.translate(bx.xPx, bx.yPx)
        bx.visual.drawBackground(canvas, bx.wPx, bx.hPx)
        bx.visual.drawBorder(canvas, bx.wPx, bx.hPx)
        canvas.restoreToCount(save)
    }
}

internal fun BakeText.drawInlineFragments(canvas: Canvas): Boolean {
    ensureInlineTextCache()
    val frags = preparedInlineFragments
    if (frags.isEmpty()) return false
    val hasShadows = textShadows.isNotEmpty()
    val sp = if (hasShadows) shadowPaint ?: TextPaint(paint).also { shadowPaint = it } else null
    var rp: TextPaint? = null
    for (i in frags.indices) {
        val frag = frags[i]
        val fp = frag.paint
        val runs = frag.fontRuns
        if (runs == null) {
            if (hasShadows && sp != null) {
                drawBakeTextShadows(canvas, textShadows, fp, sp) { c, p, ox, oy ->
                    c.drawTextRun(
                        frag.text, 0, frag.text.length, 0, frag.text.length,
                        frag.xPx + ox, frag.baselinePx + oy, frag.rtl, p,
                    )
                }
            }
            canvas.drawTextRun(
                frag.text, 0, frag.text.length, 0, frag.text.length,
                frag.xPx, frag.baselinePx, frag.rtl, fp,
            )
        } else {
            val runP = rp ?: runPaint ?: TextPaint(fp).also { runPaint = it }.also { rp = it }
            if (hasShadows && sp != null) {
                drawBakeTextShadows(canvas, textShadows, fp, sp) { c, p, ox, oy ->
                    drawPreparedFontRuns(c, frag, runs, p, runP, ox, oy)
                }
            }
            drawPreparedFontRuns(canvas, frag, runs, fp, runP, 0f, 0f)
        }
        if (frag.hasUnderline) {
            decorationPaint.color = frag.argb
            canvas.drawRect(frag.xPx, frag.underlineTopPx, frag.xPx + frag.widthPx, frag.underlineBottomPx, decorationPaint)
        }
        if (frag.hasStrike) {
            decorationPaint.color = frag.argb
            canvas.drawRect(frag.xPx, frag.strikeTopPx, frag.xPx + frag.widthPx, frag.strikeBottomPx, decorationPaint)
        }
    }
    return true
}

private fun drawPreparedFontRuns(
    canvas: Canvas,
    frag: PreparedInlineFragment,
    runs: List<BakeFontRun>,
    basePaint: TextPaint,
    scratchPaint: TextPaint,
    ox: Float,
    oy: Float,
) {
    scratchPaint.set(basePaint)
    var curX = frag.xPx + ox
    val baselineY = frag.baselinePx + oy
    for (j in runs.indices) {
        val r = runs[j]
        if (r.end <= r.start) continue
        scratchPaint.typeface = r.typeface
        canvas.drawTextRun(frag.text, r.start, r.end, r.start, r.end, curX, baselineY, frag.rtl, scratchPaint)
        curX += scratchPaint.getRunAdvance(frag.text, r.start, r.end, r.start, r.end, frag.rtl, r.end)
    }
}
