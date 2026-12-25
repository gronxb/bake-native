package com.bakenative.batch

import android.graphics.Paint
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.view.View
import com.bakenative.BakeControlView
import com.bakenative.BakeFontRegistry
import com.bakenative.BakeInlineRun
import com.bakenative.BakeResolvedFont
import com.bakenative.BakeText
import com.bakenative.BakeTextInput
import com.bakenative.BakeTypefaceCache
import com.bakenative.BakeViewHost
import com.bakenative.applyInlineRuns
import com.bakenative.applyRuns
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
    ((view as? BakeControlView)?.authorLabel ?: view as? BakeText)?.applyCountedLines(text.countedLines)
    if (view is BakeTextInput && text.runs.isNotEmpty()) view.applyRunFamily(first.fontFamily)
    if (view !is BakeText) return
    if (text.runs.isNotEmpty()) view.applyRunFamily(first.fontFamily)
    // Only the pieces of inline paint are drawn from the runs. Core sends the paint first.
    if (view.hasInlinePaint) {
        view.applyRuns(text.runs) { take(it) }
    } else if (view.inlineRuns.isNotEmpty()) {
        view.applyInlineRuns(emptyList())
    }
    if (!mixed) return
    view.styledTextPending = view.hasInlinePaint
    if (!view.hasInlinePaint) view.styledText = styledText(value, text.runs, density)
    view.layoutDirty = true
    view.directMeasuredWidthPx = -1
    view.invalidate()
}

/** Takes the values of a decoded run. False when they were equal. */
private fun BakeInlineRun.take(run: DecodedTextRun): Boolean {
    val runItalic = run.italic != 0
    if (text == run.text && fontFamily == run.fontFamily && argb == run.argb && fontSizeDp == run.fontSize &&
        weight == run.weight && italic == runItalic && textDecoration == run.textDecoration &&
        letterSpacingDp == run.letterSpacing && lineHeightDp == run.lineHeight &&
        synthesis == run.synthesis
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
            )
        },
        density,
    )
}

private fun styledText(value: String, runs: List<DecodedTextRun>, density: Float): SpannableString {
    val styled = SpannableString(value)
    var start = 0
    for (run in runs) {
        if (run.text.isEmpty()) continue
        val end = start + run.text.length
        val font = BakeFontRegistry.resolve(
            parseCssFamilyList(run.fontFamily), run.weight, run.italic != 0, run.synthesis, run.text,
        )
        styled.setSpan(RunSpan(run, density, font), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        // After the span of the run, whose font they replace.
        font?.runs?.let { BakeFontRegistry.addSpans(styled, start, it) }
        start = end
    }
    styled.setSpan(RunHeights, 0, styled.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
    return styled
}

// Spans outlive the borrowed run, so capture only the drawing values.
private class RunSpan(run: DecodedTextRun, density: Float, font: BakeResolvedFont?) : MetricAffectingSpan() {
    val lineHeight = (run.lineHeight * density).roundToInt()
    private val spacing = if (run.fontSize > 0f) run.letterSpacing / run.fontSize else 0f
    private val color = run.argb
    private val decoration = run.textDecoration
    private val sizePx = run.fontSize * density
    private val face = font?.primaryTypeface
        ?: BakeTypefaceCache.getForText(run.text, run.weight, run.italic != 0, run.synthesis)

    override fun updateMeasureState(paint: TextPaint) {
        paint.typeface = face
        paint.textSize = sizePx
        paint.letterSpacing = spacing
    }

    override fun updateDrawState(paint: TextPaint) {
        updateMeasureState(paint)
        paint.shader = null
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
