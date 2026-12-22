package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

internal class BakeTextMeasurer(
    private val density: Float,
    textLocale: Locale? = null,
) {
    val lines = BakeTextLines()

    // Rust caches layout sizes. Reuse the paint needed to shape a miss.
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
        return measureFace(text, fontSizeDp, face, maxLines, maxWidthDp)
    }

    /**
     * Exact single/multi-line advance width at device scale (matching Blink zoom-for-DSF
     * `LayoutUnit` 1/64 device-px precision), avoiding `Layout.getDesiredWidth`'s whole-dp
     * `Math.ceil` inflation that accumulates across inline runs and shifts right-aligned/RTL text.
     */
    private fun measureDesiredDp(
        text: String,
        fontSizeDp: Float,
        face: Typeface,
        runs: List<BakeFontRun>?,
    ): Float {
        paint.textSize = fontSizeDp * density
        paint.typeface = face
        fun advance(start: Int, end: Int): Float {
            val width = if (start == 0 && end == text.length && runs == null) {
                lines.line(text, paint)?.getWidth(0, end)
            } else null
            val exact = width ?: paint.getRunAdvance(text, start, end, start, end, false, end)
            return if (exact > 0f) exact else paint.measureText(text, start, end)
        }
        var widestPx = 0f
        var start = 0
        while (start < text.length) {
            var end = start
            while (end < text.length && text[end] != '\n' && text[end] != '\r') end++
            if (end > start) {
                var width = 0f
                if (runs == null) {
                    width = advance(start, end)
                } else for (run in runs) {
                    val from = max(start, run.start)
                    val to = min(end, run.end)
                    if (to <= from) continue
                    paint.typeface = run.typeface
                    width += advance(from, to)
                }
                widestPx = max(widestPx, width)
            }
            start = end + 1
            if (start < text.length && text[end] == '\r' && text[start] == '\n') start++
        }
        paint.typeface = face
        paint.textSize = fontSizeDp
        if (widestPx > 0f) return BakeTextLayoutMath.ceilDeviceLayoutUnitDp(widestPx, density)
        return Layout.getDesiredWidth(if (runs == null) text else BakeFontRegistry.toSpannable(text, runs), paint)
    }

    internal fun measureFace(
        text: String,
        fontSizeDp: Float,
        face: Typeface,
        maxLines: Int,
        maxWidthDp: Float,
        fontVariantNumeric: Int = 0,
        runs: List<BakeFontRun>? = null,
    ): Long {
        paint.fontFeatureSettings = fontFeatureSettingsForNumeric(fontVariantNumeric)
        try {
            val naturalLineHDp = lineMetrics(face, fontSizeDp)[2]
            if (text.isEmpty()) {
                return BakeTextLayoutMath.packFloats(0f, naturalLineHDp)
            }
            val desiredDp = measureDesiredDp(text, fontSizeDp, face, runs)
            val hasMaxW = maxWidthDp >= 0f && maxWidthDp.isFinite()

            if (maxLines == 1 || !hasMaxW || desiredDp <= maxWidthDp + 0.05f) {
                val wDp = if (hasMaxW) min(desiredDp, maxWidthDp) else desiredDp
                val lineCount = if (maxLines == 1) 1 else BakeTextLayoutMath.countHardBreakLines(text, maxLines)
                return BakeTextLayoutMath.packFloats(wDp, lineCount * naturalLineHDp)
            }

            val scale = 8f
            paint.textSize = fontSizeDp * scale
            val layoutWidth = max(1, (maxWidthDp * scale).roundToInt())
            val layoutText = if (runs == null) withExplicitHyphenBreaks(text) else BakeFontRegistry.toSpannable(text, runs)
            val builder = StaticLayout.Builder.obtain(layoutText, 0, layoutText.length, paint, layoutWidth)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setIncludePad(false)
            if (maxLines > 0) {
                builder.setMaxLines(maxLines)
                builder.setEllipsize(TextUtils.TruncateAt.END)
            }
            val sl = builder.build()
            val wDp = if (sl.lineCount > 1) maxWidthDp else min(sl.getLineWidth(0) / scale, maxWidthDp)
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

    // The synchronous JNI reader copies exactly text.length floats before it
    // returns. Bound retained scratch space even if the app passes a huge run.
    private var runChars: CharArray? = null
    private var runWidths: FloatArray? = null

    // Return logical advances indexed by UTF-16, including zero-width continuation units.
    fun runAdvances(
        families: String, text: String, size: Float, weight: Int, italic: Boolean, rtl: Boolean, numeric: Int,
        borrow: Boolean = false,
    ): FloatArray {
        val resolved = if (families.isEmpty()) null else
            BakeFontRegistry.resolve(parseCssFamilyList(families), weight, italic, FONT_SYNTHESIS_ALL, text)
        val length = text.length
        val chars: CharArray
        val widths: FloatArray
        if (borrow && length <= 4096) {
            if ((runChars?.size ?: -1) < length) {
                val capacity = maxOf(length, 64)
                runChars = CharArray(capacity)
                runWidths = FloatArray(capacity)
            }
            chars = runChars!!
            widths = runWidths!!
            text.toCharArray(chars, 0, 0, length)
        } else {
            chars = text.toCharArray()
            widths = FloatArray(length)
        }
        paint.textSize = size * density
        paint.fontFeatureSettings = fontFeatureSettingsForNumeric(numeric)
        fun shape(start: Int, end: Int, face: Typeface) {
            paint.typeface = face
            paint.getTextRunAdvances(chars, start, end - start, start, end - start, rtl, widths, start)
        }
        try {
            val runs = resolved?.runs
            if (runs.isNullOrEmpty()) {
                shape(0, length, resolved?.primaryTypeface ?: BakeTypefaceCache.getForText(text, weight, italic))
            } else {
                for (run in runs) shape(run.start, run.end, run.typeface)
            }
        } finally {
            paint.fontFeatureSettings = null
        }
        for (i in 0 until length) widths[i] /= density
        return widths
    }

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
        // A named stack ending in the default face still needs a measured width.
        // Canvas has no mutable host fallback when the styled query declines.
        if (families.isEmpty() && fontVariantNumeric == 0) return 0L
        val resolved = BakeFontRegistry.resolve(families, weight, italic, fontSynthesis, text)
        val face = resolved?.primaryTypeface ?: BakeTypefaceCache.getForText(text, weight, italic)
        return measureFace(
            text, fontSizeDp, face, maxLines, maxWidthDp, fontVariantNumeric, resolved?.runs?.takeIf { it.size > 1 },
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

    private fun lineMetrics(face: Typeface, fontSizeDp: Float): FloatArray {
        paint.textSize = fontSizeDp
        paint.typeface = face
        val fm = paint.fontMetrics
        val ascent = round(-fm.ascent * density) / density
        val descent = round(fm.descent * density) / density
        return floatArrayOf(ascent, descent, (ascent + descent).coerceAtLeast(1f))
    }
}
