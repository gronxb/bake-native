package com.bakenative

import android.graphics.Canvas
import android.text.TextPaint
import com.bakenative.batch.ensureStyledText
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Unpack a 16-bit 1/64 px LayoutUnit back to logical dp/px. */
internal fun unpackLayoutUnit(units: Int): Float = (units and 0xFFFF).toFloat() / 64f

/** Multiply an ARGB color's alpha channel by `opacity` in `[0, 1]`. */
internal fun scaleInlineAlpha(argb: Int, opacity: Float): Int {
    if (opacity >= 0.999f) return argb
    val a = (((argb ushr 24) and 0xFF) * opacity).roundToInt().coerceIn(0, 255)
    return (a shl 24) or (argb and 0x00FF_FFFF)
}

/** Pure text extraction for a fragment ([sign] when core emitted an ellipsis fragment). */
internal fun sliceInlineFragmentText(
    text: String, utf16Start: Int, utf16End: Int, isEllipsis: Boolean, sign: String = ELLIPSIS,
): String {
    if (isEllipsis) return sign
    if (utf16Start < 0 || utf16End <= utf16Start || utf16End > text.length) return ""
    return text.substring(utf16Start, utf16End)
}

/**
 * Decoded `INLINE_BOX` (tag 11) + optional `INLINE_BOX_BORDER` (tag 13) in logical dp. Mutable, like the two
 * classes below: the decoder and each view fill their own objects again, so a commit allocates none.
 */
internal data class BakeInlineBoxPaint(
    var x: Float = 0f,
    var y: Float = 0f,
    var w: Float = 0f,
    var h: Float = 0f,
    var bgArgb: Int = 0,
    var borderColorTop: Int = 0,
    var borderColorRight: Int = 0,
    var borderColorBottom: Int = 0,
    var borderColorLeft: Int = 0,
    var borderTop: Float = 0f,
    var borderRight: Float = 0f,
    var borderBottom: Float = 0f,
    var borderLeft: Float = 0f,
    var borderStyle: Int = 0,
    var radiusTl: Float = 0f,
    var radiusTr: Float = 0f,
    var radiusBr: Float = 0f,
    var radiusBl: Float = 0f,
    var opacity: Float = 0f,
    var backgroundClip: Int = 0,
    var borderIsRing: Boolean = false,
    /** `BORDER_JOINS` (tag 14): how far the line between two sides goes beyond the padding box, for each corner. */
    var joinTlX: Float = 0f,
    var joinTlY: Float = 0f,
    var joinTrX: Float = 0f,
    var joinTrY: Float = 0f,
    var joinBrX: Float = 0f,
    var joinBrY: Float = 0f,
    var joinBlX: Float = 0f,
    var joinBlY: Float = 0f,
) {
    /** Takes the values of `from`. False when they were equal. */
    fun set(from: BakeInlineBoxPaint): Boolean {
        if (this == from) return false
        x = from.x
        y = from.y
        w = from.w
        h = from.h
        bgArgb = from.bgArgb
        borderColorTop = from.borderColorTop
        borderColorRight = from.borderColorRight
        borderColorBottom = from.borderColorBottom
        borderColorLeft = from.borderColorLeft
        borderTop = from.borderTop
        borderRight = from.borderRight
        borderBottom = from.borderBottom
        borderLeft = from.borderLeft
        borderStyle = from.borderStyle
        radiusTl = from.radiusTl
        radiusTr = from.radiusTr
        radiusBr = from.radiusBr
        radiusBl = from.radiusBl
        opacity = from.opacity
        backgroundClip = from.backgroundClip
        borderIsRing = from.borderIsRing
        joinTlX = from.joinTlX
        joinTlY = from.joinTlY
        joinTrX = from.joinTrX
        joinTrY = from.joinTrY
        joinBrX = from.joinBrX
        joinBrY = from.joinBrY
        joinBlX = from.joinBlX
        joinBlY = from.joinBlY
        return true
    }
}

/** Decoded `INLINE_TEXT` (tag 12) command in logical coordinates (dp) from the corner of the content box. */
internal data class BakeInlineTextFragment(
    var x: Float = 0f,
    var y: Float = 0f,
    var w: Float = 0f,
    var h: Float = 0f,
    var runIndex: Int = 0,
    var rtl: Boolean = false,
    var isEllipsis: Boolean = false,
    var baseline: Float = 0f,
    var ascent: Float = 0f,
    var descent: Float = 0f,
    var utf16Start: Int = 0,
    var utf16End: Int = 0,
    var line: Int = 0,
) {
    /** Takes the values of `from`. False when they were equal. */
    fun set(from: BakeInlineTextFragment): Boolean {
        if (this == from) return false
        x = from.x
        y = from.y
        w = from.w
        h = from.h
        runIndex = from.runIndex
        rtl = from.rtl
        isEllipsis = from.isEllipsis
        baseline = from.baseline
        ascent = from.ascent
        descent = from.descent
        utf16Start = from.utf16Start
        utf16End = from.utf16End
        line = from.line
        return true
    }
}

/** Retained styled text run backing `BakeInlineTextFragment` rendering. */
internal data class BakeInlineRun(
    var text: String = "",
    var fontFamily: String = "",
    var argb: Int = 0,
    var fontSizeDp: Float = 0f,
    var weight: Int = 0,
    var italic: Boolean = false,
    var textDecoration: Int = 0,
    var letterSpacingDp: Float = 0f,
    var lineHeightDp: Float = 0f,
    var synthesis: Int = FONT_SYNTHESIS_ALL,
    var joinsPrevious: Boolean = false,
) {
    /** Takes the values of `from`. False when they were equal. */
    fun set(from: BakeInlineRun): Boolean {
        if (this == from) return false
        text = from.text
        fontFamily = from.fontFamily
        argb = from.argb
        fontSizeDp = from.fontSizeDp
        weight = from.weight
        italic = from.italic
        textDecoration = from.textDecoration
        letterSpacingDp = from.letterSpacingDp
        lineHeightDp = from.lineHeightDp
        synthesis = from.synthesis
        joinsPrevious = from.joinsPrevious
        return true
    }
}

/** Pre-configured shared `BakeBoxVisual` cached outside `onDraw` for zero-alloc draws. */
internal class PreparedInlineBox(
    val visual: BakeBoxVisual,
    val xPx: Float,
    val yPx: Float,
    val wPx: Float,
    val hPx: Float,
)

/**
 * Pre-sliced, pre-resolved text fragment cached outside `onDraw` for zero-alloc draws. Its place is from the corner of
 * the content box: a paragraph that only moves gets new insets and keeps its fragments.
 */
internal class PreparedInlineFragment(
    val text: String,
    val paint: TextPaint,
    val fontRuns: List<BakeFontRun>?,
    val xPx: Float,
    val baselinePx: Float,
    val ascentPx: Float,
    val widthPx: Float,
    val rtl: Boolean,
    val argb: Int,
    val hasUnderline: Boolean,
    val hasStrike: Boolean,
) {
    private var linesBaselinePx = Float.NaN
    var underlineTopPx = 0f
        private set
    var underlineBottomPx = 0f
        private set
    var strikeTopPx = 0f
        private set
    var strikeBottomPx = 0f
        private set

    /** The lines are rounded from the baseline in the view, so another inset can move them by another amount. */
    fun placeLines(baselinePx: Float, underlineOffsetDp: Float, density: Float) {
        if (!hasUnderline && !hasStrike || linesBaselinePx == baselinePx) return
        linesBaselinePx = baselinePx
        val lines = BakeDecorationLines.rule.lines(baselinePx, paint.textSize, ascentPx, underlineOffsetDp, density)
        val thickness = BakeDecorationLines.thickness(lines)
        underlineTopPx = BakeDecorationLines.underlineTop(lines)
        underlineBottomPx = underlineTopPx + thickness
        strikeTopPx = BakeDecorationLines.lineThroughTop(lines)
        strikeBottomPx = strikeTopPx + thickness
    }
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

/** The view's own list, made when the first item comes. */
internal fun <T> ownList(list: List<T>): ArrayList<T> = list as? ArrayList<T> ?: ArrayList(list)

/** Writes the borrowed `next` into this list and keeps its objects. False when nothing changed. */
internal inline fun <T, S> ArrayList<T>.keep(next: List<S>, make: () -> T, write: T.(S) -> Boolean): Boolean {
    var changed = size != next.size
    while (size > next.size) removeAt(size - 1)
    for (i in next.indices) {
        if (i == size) add(make())
        if (get(i).write(next[i])) changed = true
    }
    return changed
}

/** Both lists are borrowed: the view copies their values. */
internal fun BakeText.applyInlinePaint(
    boxes: List<BakeInlineBoxPaint>,
    fragments: List<BakeInlineTextFragment>,
) {
    if (!hasInlinePaint && boxes.isEmpty() && fragments.isEmpty()) return
    val ownBoxes = ownList(inlineBoxes)
    val ownFragments = ownList(inlineFragments)
    val boxesChanged = ownBoxes.keep(boxes, { BakeInlineBoxPaint() }) { set(it) }
    val fragmentsChanged = ownFragments.keep(fragments, { BakeInlineTextFragment() }) { set(it) }
    inlineBoxes = ownBoxes
    inlineFragments = ownFragments
    if (!boxesChanged && !fragmentsChanged) return
    if (!hasInlinePaint) {
        ensureStyledText()
        inlineRuns = emptyList()
        preparedInlineBoxes = emptyList()
        preparedInlineFragments = emptyList()
    }
    inlineCache.onPaintUpdated(boxesChanged, fragmentsChanged, hasInlinePaint)
    invalidate()
}

internal fun BakeText.applyInlineRuns(runs: List<BakeInlineRun>) = applyRuns(runs) { set(it) }

/** `runs` is borrowed: the view copies its values. */
internal inline fun <S> BakeText.applyRuns(runs: List<S>, write: BakeInlineRun.(S) -> Boolean) {
    if (inlineRuns.isEmpty() && runs.isEmpty()) return
    val own = ownList(inlineRuns)
    val changed = own.keep(runs, { BakeInlineRun() }, write)
    inlineRuns = own
    if (!changed) return
    inlineCache.markTextDirty(hasInlinePaint)
    invalidate()
    invalidateShadowInTextColor()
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
                    synthesis = fontSynthesis,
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
    val sign = signOf(textOverflow) ?: ELLIPSIS
    val nextFrags = ArrayList<PreparedInlineFragment>(inlineFragments.size)
    for (i in inlineFragments.indices) {
        val frag = inlineFragments[i]
        if (frag.runIndex !in activeRuns.indices) continue
        val run = activeRuns[frag.runIndex]
        val slice = sliceInlineFragmentText(run.text, frag.utf16Start, frag.utf16End, frag.isEllipsis, sign)
        if (slice.isEmpty()) continue
        val families = if (run.fontFamily.isNotEmpty()) parseCssFamilyList(run.fontFamily) else fontFamilies
        val resolved = if (frag.isEllipsis) null
        else BakeFontRegistry.resolve(families, run.weight, run.italic, run.synthesis, slice)
        val fp = TextPaint(paint)
        fp.color = run.argb
        fp.textSize = run.fontSizeDp * d
        fp.letterSpacing = if (!frag.isEllipsis && run.fontSizeDp > 0f) run.letterSpacingDp / run.fontSizeDp else 0f
        fp.fontFeatureSettings = numericFeatures
        fp.typeface = if (frag.isEllipsis) signTypeface(sign, families, run.weight, run.italic, run.synthesis)
        else resolved?.primaryTypeface ?: BakeTypefaceCache.get(run.weight, run.italic, run.synthesis)
        val fontRuns = resolved?.runs
        val fragW = frag.w * d
        val deco = if (frag.isEllipsis) 0 else (run.textDecoration and 3)
        nextFrags.add(
            PreparedInlineFragment(
                text = slice,
                paint = fp,
                fontRuns = fontRuns,
                xPx = frag.x * d,
                baselinePx = frag.baseline * d,
                ascentPx = frag.ascent * d,
                widthPx = fragW,
                rtl = frag.rtl,
                argb = run.argb,
                hasUnderline = (deco and 1) != 0 && fragW > 0.5f,
                hasStrike = (deco and 2) != 0 && fragW > 0.5f,
            ),
        )
    }
    preparedInlineFragments = nextFrags
}

/** The left edge in the view of the pieces of text that the core placed, at most 0. */
internal fun BakeText.inlineTextLeftPx(): Float {
    var left = 0f
    for (i in inlineFragments.indices) left = min(left, insetLeftPx + inlineFragments[i].x * density)
    return left
}

/** The right edge in the view of the pieces of text that the core placed, at least 0. */
internal fun BakeText.inlineTextRightPx(): Float {
    var right = 0f
    for (i in inlineFragments.indices) {
        right = max(right, insetLeftPx + (inlineFragments[i].x + inlineFragments[i].w) * density)
    }
    return right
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
        // The insets at the time of drawing: they can come after the fragments, and without them.
        val x = insetLeftPx + frag.xPx
        val baseline = insetTopPx + frag.baselinePx
        val fp = frag.paint
        val runs = frag.fontRuns
        if (runs == null) {
            if (hasShadows && sp != null) {
                drawBakeTextShadows(canvas, textShadows, fp, sp) { c, p, ox, oy ->
                    c.drawTextRun(
                        frag.text, 0, frag.text.length, 0, frag.text.length,
                        x + ox, baseline + oy, frag.rtl, p,
                    )
                }
            }
            canvas.drawTextRun(
                frag.text, 0, frag.text.length, 0, frag.text.length,
                x, baseline, frag.rtl, fp,
            )
        } else {
            val runP = rp ?: runPaint ?: TextPaint(fp).also { runPaint = it }.also { rp = it }
            if (hasShadows && sp != null) {
                drawBakeTextShadows(canvas, textShadows, fp, sp) { c, p, ox, oy ->
                    drawPreparedFontRuns(c, frag, runs, p, runP, x + ox, baseline + oy)
                }
            }
            drawPreparedFontRuns(canvas, frag, runs, fp, runP, x, baseline)
        }
        frag.placeLines(baseline, underlineOffsetDp, density)
        if (frag.hasUnderline) {
            decorationPaint.color = frag.argb
            canvas.drawRect(x, frag.underlineTopPx, x + frag.widthPx, frag.underlineBottomPx, decorationPaint)
        }
        if (frag.hasStrike) {
            decorationPaint.color = frag.argb
            canvas.drawRect(x, frag.strikeTopPx, x + frag.widthPx, frag.strikeBottomPx, decorationPaint)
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
    x: Float,
    baselineY: Float,
) {
    scratchPaint.set(basePaint)
    var curX = x
    // A piece has one direction. Its fonts follow each other from the right in right-to-left text.
    for (j in runs.indices) {
        val r = runs[if (frag.rtl) runs.lastIndex - j else j]
        if (r.end <= r.start) continue
        scratchPaint.typeface = r.typeface
        canvas.drawTextRun(frag.text, r.start, r.end, r.start, r.end, curX, baselineY, frag.rtl, scratchPaint)
        curX += scratchPaint.getRunAdvance(frag.text, r.start, r.end, r.start, r.end, frag.rtl, r.end)
    }
}
