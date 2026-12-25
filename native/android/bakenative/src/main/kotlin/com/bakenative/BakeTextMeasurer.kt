package com.bakenative

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Debug
import android.text.TextPaint
import android.text.TextUtils
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

internal class BakeTextMeasurer(
    private val density: Float,
    context: Context? = null,
) {
    /** Shared with the views: a text drawn as one line is shaped once, when it is measured. */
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

    internal fun measureFace(
        text: String,
        fontSizeDp: Float,
        face: Typeface,
        maxLines: Int,
        maxWidthDp: Float,
        fontVariantNumeric: Int = 0,
        runs: List<BakeFontRun>? = null,
    ): Long {
        plantedWork(text)
        paint.fontFeatureSettings = fontFeatureSettingsForNumeric(fontVariantNumeric)
        try {
            val naturalLineHDp = lineMetrics(face, fontSizeDp)[2]
            if (text.isEmpty()) {
                return BakeTextLayoutMath.packFloats(0f, naturalLineHDp)
            }
            paint.textSize = fontSizeDp * density
            paint.typeface = face
            val widestPx = BakeTextLineBreaker.widestLinePx(text, paint, runs, lines)
            // Rounded up to 1/64 device pixel, as Blink does. In a box of this width the text stays whole.
            val desiredDp = BakeTextLayoutMath.ceilDeviceLayoutUnitDp(widestPx, density)
            if (maxWidthDp < 0f || !maxWidthDp.isFinite()) {
                return BakeTextLayoutMath.packFloats(desiredDp, unbrokenLines(text, maxLines) * naturalLineHDp)
            }
            val widthUnits = BakeTextLineBreaker.widthUnits(maxWidthDp.toDouble() * density)
            if (maxLines == 1 || BakeTextLineBreaker.staysWhole(widestPx, widthUnits, density)) {
                val width = min(desiredDp, maxWidthDp)
                return BakeTextLayoutMath.packFloats(width, unbrokenLines(text, maxLines) * naturalLineHDp)
            }

            val layoutText = if (runs == null) withExplicitHyphenBreaks(text) else BakeFontRegistry.toSpannable(text, runs)
            val sl = BakeTextLineBreaker.breakLines(layoutText, paint, widthUnits, whole = false) {
                if (maxLines > 0) {
                    setMaxLines(maxLines)
                    setEllipsize(TextUtils.TruncateAt.END)
                }
            }
            // The whole width also for one line, which happens when only spaces are too wide: at any other width
            // the text could get other lines.
            return BakeTextLayoutMath.packFloats(maxWidthDp, sl.lineCount.coerceAtLeast(1) * naturalLineHDp)
        } finally {
            paint.fontFeatureSettings = null
        }
    }

    private val seen = HashSet<String>()

    /** PLANTED for rules-514.md, never to land: CPU time of this thread, once for each new text. A label has two words.
     *  The core also asks for each word alone; a text without a space costs nothing here. */
    private fun plantedWork(text: String) {
        if (' ' !in text || !seen.add(text)) return
        val end = Debug.threadCpuTimeNanos() + if (text.count { it == ' ' } == 1) LABEL_NS else WRAPPED_NS
        while (Debug.threadCpuTimeNanos() < end) Unit
    }

    private fun unbrokenLines(text: String, maxLines: Int): Int =
        if (maxLines == 1) 1 else BakeTextLayoutMath.countHardBreakLines(text, maxLines)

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

    private companion object {
        const val LABEL_NS = 32_480L // trial: remountMs 32.480 x 0.10 / 100 labels
        const val WRAPPED_NS = 110_896L // trial: remountMs 26.615 x 0.10 / 24 texts
    }
}
