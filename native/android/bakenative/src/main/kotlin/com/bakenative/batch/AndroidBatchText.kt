package com.bakenative.batch

import android.graphics.Paint
import android.graphics.Typeface
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.CharacterStyle
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.view.View
import com.bakenative.BakeControlView
import com.bakenative.BakeFontRegistry
import com.bakenative.BakeInlineRun
import com.bakenative.BakeText
import com.bakenative.BakeTextInput
import com.bakenative.BakeTypefaceCache
import com.bakenative.BakeViewHost
import com.bakenative.applyInlineRuns
import com.bakenative.applyRuns
import com.bakenative.bakeText
import com.bakenative.parseCssFamilyList
import kotlin.math.roundToInt

private val emptyRun = DecodedTextRun("", "", 0xff000000.toInt(), 400, 0, 0, 16f, 0f, 0f)

internal fun BakeViewHost.applyBatchText(view: View, text: DecodedTextRuns) {
    val first = text.runs.firstOrNull() ?: emptyRun
    // Core sends display text with text-transform already applied. Keep UTF-16 span offsets
    // in the same string used for accessibility and drawing, including surrogate pairs.
    val mixed = text.runs.size > 1
    val value = if (mixed) text.runs.joinToString("") { it.text } else first.text
    val (top, right, bottom, left) = text.insets
    setText(
        view, value, first.argb, first.fontSize, first.weight, text.maxLines, text.textAlign,
        first.italic != 0, first.textDecoration, text.textOverflow, text.direction,
        first.lineHeight, first.letterSpacing, top, right, bottom, left,
    )
    ((view as? BakeControlView)?.authorLabel ?: view.bakeText)?.applyUnbroken(text.unbroken)
    if (view is BakeTextInput && text.runs.isNotEmpty()) view.applyRunFamily(first.fontFamily)
    val target = view.bakeText ?: return
    if (text.runs.isNotEmpty()) target.applyRunFamily(first.fontFamily)
    // Only the pieces of inline paint are drawn from the runs. Core sends the paint first.
    if (target.hasInlinePaint) {
        target.applyRuns(text.runs) { take(it) }
    } else if (target.inlineRuns.isNotEmpty()) {
        target.applyInlineRuns(emptyList())
    }
    if (!mixed) return
    target.styledTextPending = target.hasInlinePaint
    if (!target.hasInlinePaint) target.styledText = styledText(value, text.runs, density)
    target.layoutDirty = true
    target.directMeasuredWidthPx = -1
    target.invalidate()
}

/** Takes the values of a decoded run. False when they were equal. */
private fun BakeInlineRun.take(run: DecodedTextRun): Boolean {
    val runItalic = run.italic != 0
    if (text == run.text && fontFamily == run.fontFamily && argb == run.argb && fontSizeDp == run.fontSize &&
        weight == run.weight && italic == runItalic && textDecoration == run.textDecoration &&
        letterSpacingDp == run.letterSpacing && lineHeightDp == run.lineHeight &&
        synthesis == run.synthesis && joinsPrevious == run.joinsPrevious
    ) return false
    text = run.text
    fontFamily = run.fontFamily
    argb = run.argb
    fontSizeDp = run.fontSize
    weight = run.weight
    italic = runItalic
    textDecoration = run.textDecoration
    letterSpacingDp = run.letterSpacing
    lineHeightDp = run.lineHeight
    synthesis = run.synthesis
    joinsPrevious = run.joinsPrevious
    return true
}

/** The styled string of a text with inline paint, built from its runs when something reads it. */
internal fun BakeText.ensureStyledText() {
    if (!styledTextPending) return
    styledTextPending = false
    styledText = styledText(
        textValue,
        inlineRuns.map {
            DecodedTextRun(
                it.text, it.fontFamily, it.argb, it.weight, if (it.italic) 1 else 0, it.textDecoration,
                it.fontSizeDp, it.letterSpacingDp, it.lineHeightDp, it.synthesis,
                it.joinsPrevious,
            )
        },
        density,
    )
}

private fun styledText(value: String, runs: List<DecodedTextRun>, density: Float): SpannableString {
    val styled = SpannableString(value)
    var start = 0
    var last: FontSpan? = null
    for (run in runs) {
        if (run.text.isEmpty()) continue
        val end = start + run.text.length
        styled.setSpan(RunSpan(run, density), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        val font = BakeFontRegistry.resolve(
            parseCssFamilyList(run.fontFamily), run.weight, run.italic != 0, run.synthesis, run.text,
        )
        val face = font?.primaryTypeface
            ?: BakeTypefaceCache.getForText(run.text, run.weight, run.italic != 0, run.synthesis)
        val spacing = if (run.fontSize > 0f) run.letterSpacing / run.fontSize else 0f
        val parts = font?.runs
        if (parts == null) {
            last = styled.setFont(last, start, end, face, spacing, run, density)
        } else {
            for (part in parts) {
                val partSpacing = if (part.spaced) spacing else 0f
                last = styled.setFont(last, start + part.start, start + part.end, part.typeface, partSpacing, run, density)
            }
        }
        start = end
    }
    styled.setSpan(RunHeights, 0, styled.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    return styled
}

/** The span of this font. It is [last], made longer, when the letters of both join and have the same font. */
private fun SpannableString.setFont(
    last: FontSpan?, start: Int, end: Int, face: Typeface, spacing: Float, run: DecodedTextRun, density: Float,
): FontSpan {
    val sizePx = run.fontSize * density
    val span = if (run.joinsPrevious && last != null && last.isLike(face, sizePx, spacing, run)) last
    else FontSpan(face, sizePx, spacing, run.weight, run.italic, run.fontFamily)
    setSpan(span, if (span === last) getSpanStart(span) else start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    return span
}

/**
 * Android joins letters only up to the end of such a span, so a color inside an Arabic word must not end it. Where no
 * letters join it ends: Android would kern over the edge when it breaks lines, and the core measured the two apart.
 * The core tells fonts apart by the weight, not by the file.
 */
private class FontSpan(
    private val face: Typeface, private val sizePx: Float, private val spacing: Float,
    private val weight: Int, private val italic: Int, private val family: String,
) : MetricAffectingSpan() {
    /** Compared without a new span, so that a text of several colors makes only one. */
    fun isLike(face: Typeface, sizePx: Float, spacing: Float, run: DecodedTextRun): Boolean =
        this.sizePx == sizePx && this.spacing == spacing && weight == run.weight && italic == run.italic &&
            family == run.fontFamily && this.face == face

    override fun updateMeasureState(paint: TextPaint) {
        paint.typeface = face
        paint.textSize = sizePx
        paint.letterSpacing = spacing
    }

    override fun updateDrawState(paint: TextPaint) = updateMeasureState(paint)
}

// Spans outlive the borrowed run, so capture only the drawing values.
private class RunSpan(run: DecodedTextRun, density: Float) : CharacterStyle() {
    val lineHeight = (run.lineHeight * density).roundToInt()
    private val color = run.argb
    private val decoration = run.textDecoration

    override fun updateDrawState(paint: TextPaint) {
        paint.color = color
        paint.isUnderlineText = decoration and 1 != 0
        paint.isStrikeThruText = decoration and 2 != 0
    }
}

// StaticLayout invokes this once per line with UTF-16 offsets into the styled string.
private object RunHeights : LineHeightSpan {
    override fun chooseHeight(
        text: CharSequence, start: Int, end: Int, spanstartv: Int, v: Int, fm: Paint.FontMetricsInt,
    ) {
        val runs = (text as Spanned).getSpans(start, end, RunSpan::class.java)
        val height = runs.maxOfOrNull { it.lineHeight } ?: return
        if (height <= 0) return
        val extra = height - (fm.descent - fm.ascent)
        fm.ascent -= Math.floorDiv(extra, 2)
        fm.descent = fm.ascent + height
    }
}
