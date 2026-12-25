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
        plantedWork(text, fontSizeDp, face, maxLines, maxWidthDp)
        val cpu0 = Debug.threadCpuTimeNanos()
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
            // The measurement itself, to compare with its repetition.
            Q444Count.hit(if (text.startsWith("Q")) "measureFace:again" else "measureFace", text, Debug.threadCpuTimeNanos() - cpu0)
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
    private var again: BakeTextMeasurer? = null

    /**
     * PLANTED for rules-514.md, never to land: real work for the page text-wrapped-update, the same measurement once more, for
     * [PLANTED_TEXTS] of the 100 texts of each update. The second text has the same letters but for the vowels and the first
     * letter. The page has only the vowels a and e, so no word was ever measured before, and neither Android nor the host
     * has it in a cache. The second measurer has a paint and lines of its own, so nothing of the first one changes.
     */
    private fun plantedWork(text: String, fontSizeDp: Float, face: Typeface, maxLines: Int, maxWidthDp: Float) {
        // The texts of the page start with their number: R0000 to R0099 are its first screen, R0100 to R6099 its 60 updates.
        if (text.length < 7 || text[0] != 'R' || text[5] != ' ') return
        val number = text.substring(1, 5).toIntOrNull() ?: return
        if (number < 100 || number % 100 >= PLANTED_TEXTS || !seen.add(text)) return
        val cpu0 = Debug.threadCpuTimeNanos()
        val measurer = again ?: BakeTextMeasurer(density).also {
            it.paint.textLocales = paint.textLocales
            again = it
        }
        val other = text.replace('R', 'Q').replace('a', 'o').replace('e', 'i')
        plantedSum += measurer.measureFace(other, fontSizeDp, face, maxLines, maxWidthDp)
        Q444Count.hit("planted:again", text, Debug.threadCpuTimeNanos() - cpu0)
    }

    companion object {
        private const val PLANTED_TEXTS = 36

        /** The sizes are used, so that the work cannot be taken out. */
        @Volatile
        internal var plantedSum = 0L
    }
}
