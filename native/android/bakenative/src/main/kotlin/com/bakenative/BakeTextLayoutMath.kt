package com.bakenative

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

/**
 * Where Chromium puts a text line's baseline, device px: the line box `lineH` tall from `top`,
 * the content area (`ascent` + descent, each already rounded to a device pixel) centred in it
 * with the leading above it floored to a device pixel, the baseline `ascent` below that.
 */
internal fun chromiumBaseline(top: Float, lineH: Float, ascent: Float, contentArea: Float): Float =
    top + floor(((lineH - contentArea) * 0.5f).toDouble()).toFloat() + ascent

/**
 * CSS Text 3 / UAX #14 allows a soft wrap opportunity after an explicit ASCII hyphen (`-`)
 * between word characters (e.g. `app-owned` -> `app-` / `owned`) even under `hyphens: none`,
 * whereas Android's Minikin suppresses hyphen breaks when `HYPHENATION_FREQUENCY_NONE` is active.
 * Inserting a zero-width space (`\u200B`) after explicit intra-word hyphens restores Chromium's
 * break opportunity without enabling automatic dictionary hyphenation and without splitting
 * negative numbers (`-14.43%`), CLI flags (`--foo`), or spaced dashes (` - `).
 */
internal fun withExplicitHyphenBreaks(text: String): String {
    if (text.indexOf('-') < 0) return text
    var sb: StringBuilder? = null
    val n = text.length
    for (i in 0 until n) {
        val c = text[i]
        if (c == '-' && i > 0 && i + 1 < n) {
            val prev = text[i - 1]
            val next = text[i + 1]
            if (!prev.isWhitespace() && prev != '-' && next.isLetter()) {
                if (sb == null) {
                    sb = StringBuilder(n + 8)
                    sb.append(text, 0, i + 1)
                } else {
                    sb.append(c)
                }
                sb.append('\u200B')
                continue
            }
        }
        sb?.append(c)
    }
    return sb?.toString() ?: text
}

internal data class BakeResolvedTypefaceStyle(
    val cacheKey: Int,
    val effectiveWeight: Int,
    val effectiveItalic: Boolean,
)

internal data class BakeDecorationMetrics(
    val underlineTop: Float,
    val underlineThickness: Float,
    val strikeTop: Float,
    val strikeThickness: Float,
)

internal data class BakeLineBox(
    val top: Float,
    val height: Float,
)

/**
 * Pure text layout, font synthesis, line-box, decoration, and packed-metric calculations.
 */
internal object BakeTextLayoutMath {
    fun countHardBreakLines(text: String, maxLines: Int): Int {
        var lines = 1
        var i = 0
        val len = text.length
        while (i < len) {
            val ch = text[i]
            if (ch == '\r') {
                lines++
                if (i + 1 < len && text[i + 1] == '\n') i++
            } else if (ch == '\n') {
                lines++
            }
            i++
        }
        return if (maxLines > 0) min(lines, maxLines) else lines
    }

    /**
     * Exact advance width at device scale (matching Blink zoom-for-DSF `LayoutUnit` 1/64 device-px
     * precision), avoiding `Layout.getDesiredWidth`'s whole-dp `Math.ceil` inflation.
     */
    fun ceilDeviceLayoutUnitDp(widthPx: Float, density: Float): Float {
        if (!(widthPx > 0f)) return 0f
        return (ceil(widthPx.toDouble() * 64.0) / (64.0 * density.toDouble())).toFloat()
    }

    fun packFloats(w: Float, h: Float): Long {
        val wb = java.lang.Float.floatToRawIntBits(w).toLong() and 0xFFFFFFFFL
        val hb = java.lang.Float.floatToRawIntBits(h).toLong() and 0xFFFFFFFFL
        return (wb shl 32) or hb
    }

    fun firstPrivateUseCodePoint(text: String): Int {
        var i = 0
        val n = text.length
        while (i < n) {
            val cp = Character.codePointAt(text, i)
            if ((cp in 0xE000..0xF8FF) || (cp in 0xF0000..0xFFFFD) || (cp in 0x100000..0x10FFFD)) {
                return cp
            }
            i += Character.charCount(cp)
        }
        return -1
    }

    /** Names a style in the typeface cache. */
    fun typefaceKey(weight: Int, italic: Boolean, fontSynthesis: Int): Int =
        (weight.coerceIn(100, 900) shl 3) or (if (italic) 4 else 0) or (fontSynthesis and 3)

    /**
     * The style to ask Android for. [faceWeight] and [faceItalic] say what the chosen file of the app's
     * default font is; without one the system font draws.
     *
     * Android emboldens a face by itself from 600 up when the style is 200 or more above it. A browser does
     * it from 600 up for every face below 600, so the style is moved to the side of that line where it belongs.
     * Otherwise it stays as asked, for the fallback fonts.
     */
    fun resolveTypefaceStyle(
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
        faceWeight: Int?,
        faceItalic: Boolean,
    ): BakeResolvedTypefaceStyle {
        val clamped = weight.coerceIn(100, 900)
        val synthWeight = (fontSynthesis and FONT_SYNTHESIS_WEIGHT) != 0
        val synthStyle = (fontSynthesis and FONT_SYNTHESIS_STYLE) != 0
        val effWeight = when {
            faceWeight == null -> if (synthWeight) clamped else 400
            synthWeight && clamped >= 600 && faceWeight < 600 -> maxOf(clamped, faceWeight + 200)
            else -> minOf(clamped, faceWeight + 199)
        }
        val effItalic = faceItalic || (italic && synthStyle)
        return BakeResolvedTypefaceStyle(typefaceKey(weight, italic, fontSynthesis), effWeight, effItalic)
    }

    fun computeEffectiveLayoutWidth(
        availW: Int,
        desiredW: Int,
        tolPx: Int,
        maxLines: Int,
        textOverflow: Int,
        singleLineBox: Boolean,
        hasSpaces: Boolean,
        sizedToText: Boolean = false,
    ): Int = if (maxLines == 1 && textOverflow == 0) {
        max(1, max(availW, desiredW))
    } else if (desiredW > availW && desiredW - availW <= tolPx &&
        (maxLines == 1 || singleLineBox || !hasSpaces || sizedToText)
    ) {
        desiredW
    } else {
        max(1, availW)
    }

    /**
     * The box got its width from its longest line. [StaticLayout][android.text.StaticLayout] takes whole
     * pixels, so a box of 94.4 px, laid out at 94, would break a line that fits.
     */
    fun isSizedToText(contentW: Float, desiredW: Float): Boolean =
        abs(contentW - desiredW) <= 1f / 16f

    fun dropLastCodePoint(text: String): String {
        if (text.isEmpty()) return text
        val drop = if (
            text.length >= 2 &&
            Character.isLowSurrogate(text[text.length - 1]) &&
            Character.isHighSurrogate(text[text.length - 2])
        ) {
            2
        } else {
            1
        }
        return text.dropLast(drop)
    }

    fun computeLineOrigin(
        insetLeftPx: Float,
        width: Float,
        advance: Float,
        textAlign: Int,
        letterSpacingPx: Float,
        adjustPreApi35Tracking: Boolean,
        noWrap: Boolean = false,
    ): Float {
        // Before Android 15, drawText put half the tracking before the first glyph.
        // CSS keeps the leading edge fixed and adds tracking after each glyph.
        val start = if (adjustPreApi35Tracking) insetLeftPx - letterSpacingPx * 0.5f else insetLeftPx
        // A single overflowing line starts at the inline start edge.
        if (noWrap && advance > width) return start
        return when (textAlign) {
            1 -> start + (width - advance) * 0.5f
            2 -> start + width - advance
            else -> start
        }
    }

    fun computeDecorationStartX(
        originX: Float,
        letterSpacingPx: Float,
        adjustPreApi35Tracking: Boolean,
    ): Float = if (adjustPreApi35Tracking) originX + letterSpacingPx * 0.5f else originX

    fun computeDecorationMetrics(
        baselineY: Float,
        textSizePx: Float,
        underlinePosPx: Float = 0f,
        underlineThickPx: Float = 0f,
        strikePosPx: Float = 0f,
        strikeThickPx: Float = 0f,
    ): BakeDecorationMetrics {
        val ulThick = if (underlineThickPx > 0f) {
            max(1f, round(underlineThickPx))
        } else {
            max(1f, round(textSizePx / 15f))
        }
        val ulTop = if (underlinePosPx > 0f) {
            round(baselineY + underlinePosPx)
        } else {
            round(baselineY + max(1f, ceil(ulThick * 0.5f)))
        }
        val stThick = if (strikeThickPx > 0f) {
            max(1f, round(strikeThickPx))
        } else {
            ulThick
        }
        val stTop = if (strikePosPx != 0f) {
            round(baselineY + strikePosPx)
        } else {
            round(baselineY - textSizePx * 0.3f - stThick * 0.5f)
        }
        return BakeDecorationMetrics(ulTop, ulThick, stTop, stThick)
    }

    fun computeLineBox(
        lineIndex: Int,
        lineCount: Int,
        insetTopPx: Float,
        contentH: Float,
        lineStep: Float,
    ): BakeLineBox {
        val singleCentered = lineCount == 1 && contentH > lineStep
        val top = if (singleCentered) insetTopPx else insetTopPx + lineIndex * lineStep
        val height = if (singleCentered) contentH else lineStep
        return BakeLineBox(top, height)
    }

    fun computeRtlLineDx(
        textDirection: Int,
        textAlign: Int,
        contentWF: Float,
        lineLeft: Float,
        lineRight: Float,
    ): Float {
        if (textAlign == 3) return 0f
        val isRight = (textDirection == 0 && textAlign == 2) || (textDirection == 1 && textAlign == 0)
        val isCenter = textAlign == 1
        return when {
            isCenter -> contentWF * 0.5f - (lineLeft + lineRight) * 0.5f
            isRight -> contentWF - lineRight
            else -> -lineLeft
        }
    }
}
