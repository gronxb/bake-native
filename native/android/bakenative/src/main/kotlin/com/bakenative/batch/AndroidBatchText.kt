package com.bakenative.batch

import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import android.view.View
import com.bakenative.BakeFontRegistry
import com.bakenative.BakeText
import com.bakenative.BakeTypefaceCache
import com.bakenative.BakeViewHost
import com.bakenative.FONT_SYNTHESIS_ALL
import com.bakenative.parseCssFamilyList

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
    if (view !is BakeText) return
    if (text.runs.isNotEmpty()) view.applyRunFamily(first.fontFamily)
    if (!mixed) return
    val styled = SpannableString(value)
    var start = 0
    for (run in text.runs) {
        if (run.text.isEmpty()) continue
        val end = start + run.text.length
        styled.setSpan(RunSpan(run, density), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        start = end
    }
    view.styledText = styled
    view.layoutDirty = true
    view.directMeasuredWidthPx = -1
    view.invalidate()
}

// Spans outlive the borrowed run, so capture only the drawing values.
private class RunSpan(run: DecodedTextRun, density: Float) : MetricAffectingSpan() {
    private val spacing = if (run.fontSize > 0f) run.letterSpacing / run.fontSize else 0f
    private val color = run.argb
    private val decoration = run.textDecoration
    private val sizePx = run.fontSize * density
    private val face = BakeFontRegistry.resolve(
        parseCssFamilyList(run.fontFamily), run.weight, run.italic != 0, FONT_SYNTHESIS_ALL, run.text,
    )?.primaryTypeface ?: BakeTypefaceCache.getForText(run.text, run.weight, run.italic != 0)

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
