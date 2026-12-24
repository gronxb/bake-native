package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.text.Spannable
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan

/**
 * The fonts of a text field. Android draws a field in one font, so each part in another font of `font-family` gets a span.
 * A text sets spans on every Android version for the same reason: the system's own fallback has another order than the list.
 */
internal class BakeFieldFonts {
    private var csv = ""
    private var families: List<String> = emptyList()
    private var weight = 400
    private var italic = false
    private var fontSynthesis = FONT_SYNTHESIS_ALL
    private var generation = -1L

    /** The CSS "first available font". It draws every part without a span and gives each line its height. */
    var typeface: Typeface = Typeface.DEFAULT
        private set
    private val line = Paint.FontMetricsInt()

    /** False as long as no text got a span, so there is none to look for. */
    private var hasSpans = false
    private var changedFrom = -1
    private var changedTo = -1

    /** True when the field has to be drawn in other fonts, also because the app has new ones. */
    fun style(weight: Int, italic: Boolean): Boolean {
        val same = weight == this.weight && italic == this.italic && generation == BakeTextLines.fontGeneration
        if (same) return false
        this.weight = weight
        this.italic = italic
        return refresh()
    }

    /** The first family of the list. It does not take the place of a list that begins with it. */
    fun firstFamily(family: String): Boolean {
        if (families.size > 1 && families.first() == family) return false
        return families(family, fontSynthesis)
    }

    fun families(csv: String, fontSynthesis: Int): Boolean {
        if (csv == this.csv && fontSynthesis == this.fontSynthesis) return false
        if (csv != this.csv) families = parseCssFamilyList(csv)
        this.csv = csv
        this.fontSynthesis = fontSynthesis
        return refresh()
    }

    private fun refresh(): Boolean {
        generation = BakeTextLines.fontGeneration
        typeface = fontsOf("", 0, 0)?.primaryTypeface ?: BakeTypefaceCache.get(weight, italic, fontSynthesis)
        return true
    }

    private fun fontsOf(text: CharSequence, from: Int, to: Int) =
        BakeFontRegistry.resolve(families, weight, italic, fontSynthesis, text, from, to)

    /** [paint] has the size and the first font of the field. */
    fun measureLine(paint: Paint) {
        paint.getFontMetricsInt(line)
    }

    /** [text] with the fonts of its parts. The same object when the first font draws all of it. */
    fun drawn(text: String): CharSequence {
        if (fontsOf(text, 0, text.length)?.runs == null) return text
        val drawn = SpannableString(text)
        forEachLine(drawn, 0, drawn.length) { from, to -> drawLine(drawn, from, to, NO_SPANS) }
        return drawn
    }

    /** From a `TextWatcher`: [count] characters at [start] took the place of [before]. */
    fun changed(start: Int, before: Int, count: Int) {
        val end = if (changedTo > start + before) changedTo + count - before else start + count
        changedFrom = if (changedFrom < 0) start else minOf(changedFrom, start)
        changedTo = end
    }

    fun drawChanged(text: Spannable) {
        val from = changedFrom
        val to = changedTo
        changedFrom = -1
        changedTo = -1
        if (from >= 0) draw(text, from.coerceAtMost(text.length), to.coerceAtMost(text.length))
    }

    /** Gives every line of [text] that the part from [from] to [to] touches its fonts. A right line stays untouched. */
    fun draw(text: Spannable, from: Int, to: Int) {
        forEachLine(text, from, to) { start, end ->
            val old = if (hasSpans) text.getSpans(start, end, BakeFieldFontSpan::class.java) else NO_SPANS
            hasSpans = drawLine(text, start, end, old) || hasSpans
        }
    }

    /** True when the line has spans. [old] are the ones it had. */
    private fun drawLine(text: Spannable, start: Int, end: Int, old: Array<BakeFieldFontSpan>): Boolean {
        val runs = fontsOf(text, start, end)?.runs
        if (runs == null) {
            for (span in old) text.removeSpan(span)
            return false
        }
        val free = old.toMutableList()
        val moved = runs.filter { run ->
            run.typeface !== typeface && !free.removeAll { it.typeface === run.typeface && it.isAt(text, run) }
        }
        for (run in moved) {
            val known = free.firstOrNull { it.typeface === run.typeface }?.also(free::remove)
            text.setSpan(known ?: BakeFieldFontSpan(run.typeface, line), run.start, run.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        for (span in free) text.removeSpan(span)
        return true
    }

    private fun BakeFieldFontSpan.isAt(text: Spanned, run: BakeFontRun) =
        text.getSpanStart(this) == run.start && text.getSpanEnd(this) == run.end

    private companion object {
        val NO_SPANS = emptyArray<BakeFieldFontSpan>()
    }
}

/** Calls [visit] for each line that has a character, from the line of [from] to the line of [to]. */
internal inline fun forEachLine(text: CharSequence, from: Int, to: Int, visit: (start: Int, end: Int) -> Unit) {
    var start = from
    while (start > 0 && text[start - 1] != '\n') start--
    while (start <= to) {
        var end = start
        while (end < text.length && text[end] != '\n') end++
        if (end > start) visit(start, end)
        start = end + 1
    }
}

/**
 * Draws a part of a field in [typeface]. The line keeps the height of the first font, whose metrics are in [line], as in a
 * text. It is not parcelable: a copied text takes no font along.
 */
internal class BakeFieldFontSpan(val typeface: Typeface, private val line: Paint.FontMetricsInt) :
    MetricAffectingSpan(), LineHeightSpan {
    override fun updateMeasureState(paint: TextPaint) {
        paint.typeface = typeface
    }

    override fun updateDrawState(paint: TextPaint) = updateMeasureState(paint)

    override fun chooseHeight(
        text: CharSequence, start: Int, end: Int, spanstartv: Int, v: Int, fm: Paint.FontMetricsInt,
    ) {
        fm.top = line.top
        fm.ascent = line.ascent
        fm.descent = line.descent
        fm.bottom = line.bottom
    }
}
