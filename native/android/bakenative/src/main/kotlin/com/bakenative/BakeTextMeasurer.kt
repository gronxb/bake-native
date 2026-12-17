package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.util.LruCache
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

internal class BakeTextMeasurer(
    private val density: Float,
    textLocale: Locale? = null,
) {
    // Layout revisits labels while resolving their parents' sizes. Key by the
    // resolved face so a newly loaded font can't reuse the fallback's metrics.
    private data class MeasureKey(
        val text: String,
        val face: Typeface,
        val size: Float,
        val lines: Int,
        val width: Float,
        val fontVariantNumeric: Int = 0,
    )

    private val measurements = LruCache<MeasureKey, Long>(256)
    private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
        hinting = Paint.HINTING_OFF
        if (textLocale != null) {
            this.textLocale = textLocale
        }
    }

    fun measure(
        text: String,
        fontSizeDp: Float,
        weight: Int,
        maxLines: Int,
        maxWidthDp: Float,
    ): Long {
        val face = BakeTypefaceCache.getForText(text, weight)
        // Bound retained text as well as entry count. Long paragraphs go straight to layout.
        if (text.length > 256) return measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp)
        val key = MeasureKey(text, face, fontSizeDp, maxLines, maxWidthDp)
        measurements.get(key)?.let { return it }
        val result = measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp)
        measurements.put(key, result)
        return result
    }

    /**
     * Exact single/multi-line advance width at device scale (matching Blink zoom-for-DSF
     * `LayoutUnit` 1/64 device-px precision), avoiding `Layout.getDesiredWidth`'s whole-dp
     * `Math.ceil` inflation that accumulates across inline runs and shifts right-aligned/RTL text.
     */
    private fun measureExactDesiredDp(text: String, fontSizeDp: Float, face: Typeface): Float {
        paint.textSize = fontSizeDp * density
        paint.typeface = face
        var widestPx = 0f
        var start = 0
        val len = text.length
        while (start <= len) {
            var nl = start
            while (nl < len && text[nl] != '\n' && text[nl] != '\r') nl++
            if (nl > start) {
                val adv = paint.getRunAdvance(text, start, nl, start, nl, false, nl)
                val wPx = if (adv > 0f) adv else paint.measureText(text, start, nl)
                if (wPx > widestPx) widestPx = wPx
            }
            start = if (nl < len && text[nl] == '\r' && nl + 1 < len && text[nl + 1] == '\n') nl + 2 else nl + 1
        }
        paint.textSize = fontSizeDp
        return if (widestPx > 0f) {
            BakeTextLayoutMath.ceilDeviceLayoutUnitDp(widestPx, density)
        } else {
            Layout.getDesiredWidth(text, paint)
        }
    }

    private fun measureMixedDesiredDp(
        text: String,
        runs: List<BakeFontRun>,
        primaryFace: Typeface,
        fontSizeDp: Float,
    ): Float {
        paint.textSize = fontSizeDp * density
        var widestPx = 0f
        var start = 0
        val len = text.length
        while (start <= len) {
            var nl = start
            while (nl < len && text[nl] != '\n' && text[nl] != '\r') nl++
            if (nl > start) {
                var linePx = 0f
                for (r in runs) {
                    val rs = max(start, r.start)
                    val re = min(nl, r.end)
                    if (re <= rs) continue
                    paint.typeface = r.typeface
                    val adv = paint.getRunAdvance(text, rs, re, rs, re, false, re)
                    linePx += if (adv > 0f) adv else paint.measureText(text, rs, re)
                }
                if (linePx > widestPx) widestPx = linePx
            }
            start = if (nl < len && text[nl] == '\r' && nl + 1 < len && text[nl + 1] == '\n') nl + 2 else nl + 1
        }
        paint.typeface = primaryFace
        paint.textSize = fontSizeDp
        return if (widestPx > 0f) {
            BakeTextLayoutMath.ceilDeviceLayoutUnitDp(widestPx, density)
        } else {
            val spanned = BakeFontRegistry.toSpannable(text, runs)
            Layout.getDesiredWidth(spanned, paint)
        }
    }

    private fun measureUncached(
        text: String,
        fontSizeDp: Float,
        face: Typeface,
        maxLines: Int,
        maxWidthDp: Float,
        fontVariantNumeric: Int = 0,
    ): Long {
        paint.fontFeatureSettings = fontFeatureSettingsForNumeric(fontVariantNumeric)
        try {
            val naturalLineHDp = lineMetrics(face, fontSizeDp)[2]
            if (text.isEmpty()) {
                return BakeTextLayoutMath.packFloats(0f, naturalLineHDp)
            }
            val desiredDp = measureExactDesiredDp(text, fontSizeDp, face)
            val hasMaxW = maxWidthDp >= 0f && maxWidthDp.isFinite()

            if (maxLines == 1 || !hasMaxW || desiredDp <= maxWidthDp + 0.05f) {
                val wDp = if (hasMaxW) min(desiredDp, maxWidthDp) else desiredDp
                val lineCount = if (maxLines == 1) 1 else BakeTextLayoutMath.countHardBreakLines(text, maxLines)
                return BakeTextLayoutMath.packFloats(wDp, lineCount * naturalLineHDp)
            }

            val scale = 8f
            paint.textSize = fontSizeDp * scale
            val layoutWidth = max(1, (maxWidthDp * scale).roundToInt())
            val layoutText = withExplicitHyphenBreaks(text)
            val builder = StaticLayout.Builder.obtain(layoutText, 0, layoutText.length, paint, layoutWidth)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setIncludePad(false)
            if (maxLines > 0) {
                builder.setMaxLines(maxLines)
                builder.setEllipsize(TextUtils.TruncateAt.END)
            }
            val sl = builder.build()
            val wDp = if (sl.lineCount > 1 && hasMaxW) {
                maxWidthDp
            } else {
                var widest = 0f
                for (i in 0 until sl.lineCount) {
                    val lw = sl.getLineWidth(i)
                    if (lw > widest) widest = lw
                }
                val wDpRaw = widest / scale
                if (hasMaxW) min(wDpRaw, maxWidthDp) else wDpRaw
            }
            val hDp = sl.lineCount.coerceAtLeast(1) * naturalLineHDp
            return BakeTextLayoutMath.packFloats(wDp, hDp)
        } finally {
            paint.fontFeatureSettings = null
        }
    }

    /**
     * The font [measure] lays `text` out in at `fontSizeDp` / `weight`: its ascent, descent and
     * `line-height: normal` (dp), ascent and descent each rounded to a device pixel, as Chromium
     * rounds them (15px Bake Parity Sans at 2x: 17.5 + 4.5 = 22, not 17 + 4). Leaves the paint at that
     * font. The core's `font_metrics` (with no text) and every measured line use it.
     */
    fun lineMetrics(text: String, fontSizeDp: Float, weight: Int): FloatArray =
        lineMetrics(BakeTypefaceCache.getForText(text, weight), fontSizeDp)

    fun measureStyled(
        fontFamilyCsv: String,
        text: String,
        fontSizeDp: Float,
        weight: Int,
        italic: Boolean,
        maxLines: Int,
        maxWidthDp: Float,
        fontSynthesis: Int,
        fontVariantNumeric: Int = 0,
    ): Long {
        val families = parseCssFamilyList(fontFamilyCsv)
        val resolved = if (families.isNotEmpty()) {
            BakeFontRegistry.resolve(families, weight, italic, fontSynthesis, text)
        } else {
            null
        }
        if (resolved == null && fontVariantNumeric == 0) {
            return 0L
        }
        val runs = resolved?.runs
        if (runs == null || runs.size <= 1) {
            val face = resolved?.primaryTypeface ?: BakeTypefaceCache.getForText(text, weight, italic)
            if (text.length > 256) {
                return measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp, fontVariantNumeric)
            }
            val key = MeasureKey(text, face, fontSizeDp, maxLines, maxWidthDp, fontVariantNumeric)
            measurements.get(key)?.let { return it }
            val result = measureUncached(text, fontSizeDp, face, maxLines, maxWidthDp, fontVariantNumeric)
            measurements.put(key, result)
            return result
        }
        return measureMixedRunsUncached(
            text, runs, resolved.primaryTypeface, fontSizeDp, maxLines, maxWidthDp, fontVariantNumeric,
        )
    }

    fun lineMetricsStyled(
        fontFamilyCsv: String,
        fontSizeDp: Float,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
    ): FloatArray? {
        val families = parseCssFamilyList(fontFamilyCsv)
        val resolved = BakeFontRegistry.resolve(families, weight, italic, fontSynthesis, "") ?: return null
        return lineMetrics(resolved.primaryTypeface, fontSizeDp)
    }

    private fun measureMixedRunsUncached(
        text: String,
        runs: List<BakeFontRun>,
        primaryFace: Typeface,
        fontSizeDp: Float,
        maxLines: Int,
        maxWidthDp: Float,
        fontVariantNumeric: Int = 0,
    ): Long {
        paint.fontFeatureSettings = fontFeatureSettingsForNumeric(fontVariantNumeric)
        try {
            val naturalLineHDp = lineMetrics(primaryFace, fontSizeDp)[2]
            if (text.isEmpty()) return BakeTextLayoutMath.packFloats(0f, naturalLineHDp)
            val desiredDp = measureMixedDesiredDp(text, runs, primaryFace, fontSizeDp)
            val hasMaxW = maxWidthDp >= 0f && maxWidthDp.isFinite()
            if (maxLines == 1 || !hasMaxW || desiredDp <= maxWidthDp + 0.05f) {
                val wDp = if (hasMaxW) min(desiredDp, maxWidthDp) else desiredDp
                val lineCount = if (maxLines == 1) 1 else BakeTextLayoutMath.countHardBreakLines(text, maxLines)
                return BakeTextLayoutMath.packFloats(wDp, lineCount * naturalLineHDp)
            }
            val spanned = BakeFontRegistry.toSpannable(text, runs)
            val scale = 8f
            paint.textSize = fontSizeDp * scale
            val layoutWidth = max(1, (maxWidthDp * scale).roundToInt())
            val builder = StaticLayout.Builder.obtain(spanned, 0, spanned.length, paint, layoutWidth)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setIncludePad(false)
            if (maxLines > 0) {
                builder.setMaxLines(maxLines)
                builder.setEllipsize(TextUtils.TruncateAt.END)
            }
            val sl = builder.build()
            val wDp = if (sl.lineCount > 1 && hasMaxW) {
                maxWidthDp
            } else {
                var widest = 0f
                for (i in 0 until sl.lineCount) {
                    val lw = sl.getLineWidth(i)
                    if (lw > widest) widest = lw
                }
                val wDpRaw = widest / scale
                if (hasMaxW) min(wDpRaw, maxWidthDp) else wDpRaw
            }
            val hDp = sl.lineCount.coerceAtLeast(1) * naturalLineHDp
            return BakeTextLayoutMath.packFloats(wDp, hDp)
        } finally {
            paint.fontFeatureSettings = null
        }
    }

    private fun lineMetrics(face: Typeface, fontSizeDp: Float): FloatArray {
        paint.textSize = fontSizeDp
        paint.typeface = face
        val fm = paint.fontMetrics
        val ascent = round(-fm.ascent * density) / density
        val descent = round(fm.descent * density) / density
        return floatArrayOf(ascent, descent, (ascent + descent).coerceAtLeast(1f))
    }
}
