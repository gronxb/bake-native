package com.bakenative

import android.graphics.Typeface
import android.os.LocaleList
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/** Prototype C. One owner per host. A view holds a strong reference past cache eviction. */
internal class BakePreparedText(private val density: Float) {
    private data class Key(
        val text: String,
        val face: Typeface?,
        val size: Float,
        val locales: LocaleList,
        val features: String?,
        val generation: Long,
        val runs: List<BakeFontRun>?,
    )

    private class Candidate(val key: Key, val width: Float, val result: Float, val layout: StaticLayout) {
        var different = false
        fun picked(): StaticLayout {
            if (different) Probe514.different++
            return layout
        }
    }

    private val recent = arrayOfNulls<Candidate>(128)
    private var next = 0

    private fun key(text: String, paint: TextPaint, runs: List<BakeFontRun>?) =
        Key(text, paint.typeface, paint.textSize, paint.textLocales, paint.fontFeatureSettings,
            BakeTextLines.fontGeneration, runs)

    private fun build(key: Key, paint: TextPaint, width: Float, rtl: Boolean): StaticLayout {
        // Never mutate the paint shared by the measurer. Keep native font size for drawing.
        val stable = TextPaint(paint)
        val source = if (key.runs == null) withExplicitHyphenBreaks(key.text)
            else BakeFontRegistry.toSpannable(key.text, key.runs)
        val pixels = max(1, ceil(width * density).toInt())
        return StaticLayout.Builder.obtain(source, 0, source.length, stable, pixels)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setTextDirection(if (rtl) TextDirectionHeuristics.RTL else TextDirectionHeuristics.FIRSTSTRONG_LTR)
            .setIncludePad(false)
            .build()
    }

    fun measure(
        text: String, paint: TextPaint, runs: List<BakeFontRun>?, desired: Float, limit: Float,
    ): StaticLayout {
        val key = key(text, paint, runs)
        val width = if (limit.isFinite() && limit >= 0f) minOf(desired, limit) else desired
        val layout = build(key, paint, width, false)
        val candidate = Candidate(key, limit, width, layout)
        recent[next] = candidate
        next = (next + 1) % recent.size
        Probe514.measured++
        if (Probe514.validate) {
            // On the correctness pass only, compare every accepted end to the old 8x
            // measurement. A mere line count cannot detect a shifted last word.
            val reference = if (desired <= width + 0.05f) {
                IntArray(BakeTextLayoutMath.countHardBreakLines(text, 0)).also { ends ->
                    var at = 0
                    for (i in ends.indices) {
                        val lf = text.indexOf('\n', at)
                        at = if (lf == -1) text.length else lf + 1
                        ends[i] = at
                    }
                }
            } else {
                val scaled = TextPaint(paint).also { it.textSize *= 8f / density }
                val old = StaticLayout.Builder.obtain(layout.text, 0, layout.text.length, scaled,
                    max(1, (width * 8f).roundToInt())).setIncludePad(false).build()
                IntArray(old.lineCount) { old.getLineEnd(it) }
            }
            if (reference.size != layout.lineCount || reference.indices.any { reference[it] != layout.getLineEnd(it) }) {
                candidate.different = true
            }
        }
        return layout
    }

    fun accept(view: BakeText, width: Float): StaticLayout? {
        if (width <= 0f || view.maxLines != 0 || view.textValue.isEmpty() || view.textAlign == 3 ||
            view.lastLetterSpacingPx != 0f || view.hasInlinePaint || view.styledText != null) return null
        val key = key(view.textValue, view.paint, view.resolvedRuns?.takeIf { it.size > 1 })
        var intrinsic: Candidate? = null
        var measured = false
        for (i in recent.indices) {
            val item = recent[(next - i - 1 + recent.size) % recent.size] ?: break
            if (item.key != key) continue
            measured = true
            if (item.width == width) return item.picked()
            if (item.result == width && intrinsic == null) intrinsic = item
        }
        if (intrinsic != null) return intrinsic.picked()
        Probe514.finalPrepare++
        if (measured) Probe514.afterMeasure++
        return build(key, view.paint, width, view.textDirection == 1)
    }
}
