package com.bakenative

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.os.Debug
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import com.bakenative.newer.Text29
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

internal class BakeTextMeasurer(
    private val density: Float,
    context: Context? = null,
) {
    val lines = BakeTextLines()

    // Rust caches layout sizes. Reuse the paint needed to shape a miss.
    internal val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        placeLettersExactly()
        if (context != null) useLanguagesOf(context)
    }

    /** True when the text has to be measured again. */
    fun useLanguagesOf(context: Context): Boolean = paint.useLanguagesOf(context)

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
            val line = if (start == 0 && end == text.length && runs == null) lines.line(text, paint) else null
            val exact = if (Build.VERSION.SDK_INT >= 29 && line != null) {
                Text29.width(line, end)
            } else {
                paint.getRunAdvance(text, start, end, start, end, false, end)
            }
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
        val planted = Q444Switch.atText(text)
        if (planted) plantedWork(text, fontSizeDp)
        Q444Switch.afterText()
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

    // Kept between the calls of runAdvances and only grown.
    private var advanceChars = CharArray(64)
    private var advances = FloatArray(64)

    /**
     * Logical advances indexed by UTF-16, including zero-width continuation units. The array is the same
     * one in the next call and can be longer than [text].
     *
     * [parts] is null for a text in one direction ([rtl]). Else it has the end of each part, times two,
     * plus one when the part is drawn from right to left; the last part ends with the text. The core
     * decides the parts, and each is shaped on its own, as it is drawn.
     */
    fun runAdvances(
        families: String, text: String, size: Float, weight: Int, italic: Boolean, rtl: Boolean, numeric: Int,
        parts: IntArray? = null,
    ): FloatArray {
        val length = text.length
        if (advances.size < length) {
            advanceChars = CharArray(max(length, advances.size * 2))
            advances = FloatArray(advanceChars.size)
        }
        text.toCharArray(advanceChars, 0, 0, length)
        val resolved = BakeFontRegistry.resolve(parseCssFamilyList(families), weight, italic, FONT_SYNTHESIS_ALL, text)
        // Fonts by character range are found for each character, so they are the same for the whole text as for
        // its parts. Only an icon character decides about the font of all the text it is in.
        val facePerPart = parts != null && resolved == null && BakeTextLayoutMath.firstPrivateUseCodePoint(text) >= 0
        var face = resolved?.primaryTypeface ?: BakeTypefaceCache.getForText(text, weight, italic)
        paint.textSize = size * density
        paint.fontFeatureSettings = fontFeatureSettingsForNumeric(numeric)
        try {
            var start = 0
            var index = 0
            while (start < length) {
                var end = length
                var partRtl = rtl
                if (parts != null) {
                    val part = parts[index++]
                    end = part ushr 1
                    partRtl = part and 1 != 0
                }
                if (facePerPart) face = BakeTypefaceCache.getForText(text.substring(start, end), weight, italic)
                shapePart(start, end, partRtl, face, resolved?.runs)
                start = end
            }
        } finally {
            paint.fontFeatureSettings = null
        }
        for (i in 0 until length) advances[i] /= density
        return advances
    }

    private fun shapePart(start: Int, end: Int, rtl: Boolean, face: Typeface, runs: List<BakeFontRun>?) {
        if (runs.isNullOrEmpty()) {
            paint.typeface = face
            BakeAndroid9Calls.textRunAdvances(paint, advanceChars, start, end, rtl, advances)
            return
        }
        for (i in runs.indices) {
            val run = runs[i]
            val from = max(start, run.start)
            val to = min(end, run.end)
            if (to <= from) continue
            paint.typeface = run.typeface
            BakeAndroid9Calls.textRunAdvances(paint, advanceChars, from, to, rtl, advances)
        }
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
            text, fontSizeDp, face, maxLines, maxWidthDp, fontVariantNumeric, resolved?.runs,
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

    private val seen = HashSet<String>()

    /**
     * PLANTED for rules-514.md, never to land: CPU time of this thread, once for each new text, about 10 % of each page.
     * The core also asks for each word alone; a text without a space costs nothing here.
     */
    private fun plantedWork(text: String, fontSizeDp: Float) {
        if (' ' !in text || !seen.add(text)) return
        val nanos = when {
            text.count { it == ' ' } == 1 -> 32_480L // label: 32.480 ms x 0.10 / 100 texts
            fontSizeDp < 12f -> 110_896L // wrapped, remount: 26.615 ms x 0.10 / 24 texts
            // The 1,000 rows of a first mount, 85.3 ms x 0.10 / 1,000. The first 9 updates of the update page have these names too.
            text.startsWith("R0") -> 8_530L
            // The other 51 updates carry the whole 10 % of 60: (33.8 ms x 0.10 x 60 - 9 x 100 x 8,530 ns) / 5,100 texts.
            else -> 38_260L
        }
        val from = Debug.threadCpuTimeNanos()
        val end = from + nanos
        while (Debug.threadCpuTimeNanos() < end) Unit
        Q444Switch.spent(Debug.threadCpuTimeNanos() - from)
    }
}
