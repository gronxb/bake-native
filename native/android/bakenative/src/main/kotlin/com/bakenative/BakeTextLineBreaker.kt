package com.bakenative

import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import com.bakenative.newer.Text29
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Where the lines of a text in one style end. Measuring, which gives the core the size of the text, and drawing
 * both ask here with the same text, font and width, so a text is drawn with the lines the core made room for.
 */
internal object BakeTextLineBreaker {
    /** Lines are broken at this many pixels for each dp on every screen: a StaticLayout takes whole pixels. */
    const val PX_PER_DP = 8f

    /** A text this much wider than its box still stays whole. */
    const val SLACK_DP = 0.05f

    /** [px] in steps of 1/64 device pixel, Chromium's `LayoutUnit` and the grid the core puts boxes on. */
    fun widthUnits(px: Double): Int = max(1, (px * 64.0).roundToInt())

    /** True when only the text's own line breaks end its lines. */
    fun staysWhole(widestPx: Float, widthUnits: Int, density: Float, slackDp: Float = SLACK_DP): Boolean =
        ceil(widestPx.toDouble() * 64.0) <= widthUnits + slackDp * density * 64.0

    /** The widest line of [text] when only its own line breaks end its lines, for the size and font of [paint]. */
    fun widestLinePx(text: String, paint: TextPaint, runs: List<BakeFontRun>?, lines: BakeTextLines?): Float {
        val face = paint.typeface
        var widest = 0f
        var start = 0
        while (start < text.length) {
            var end = start
            while (end < text.length && text[end] != '\n' && text[end] != '\r') end++
            if (end > start) {
                var width = 0f
                if (runs == null) {
                    width = advance(text, start, end, paint, lines)
                } else for (run in runs) {
                    val from = max(start, run.start)
                    val to = min(end, run.end)
                    if (to <= from) continue
                    paint.typeface = run.typeface
                    width += advance(text, from, to, paint, null)
                }
                widest = max(widest, width)
            }
            start = end + 1
            if (start < text.length && text[end] == '\r' && text[start] == '\n') start++
        }
        paint.typeface = face
        return widest
    }

    private fun advance(text: String, start: Int, end: Int, paint: TextPaint, lines: BakeTextLines?): Float {
        val line = if (start == 0 && end == text.length) lines?.line(text, paint) else null
        val exact = if (Build.VERSION.SDK_INT >= 29 && line != null) {
            Text29.width(line, end)
        } else {
            paint.getRunAdvance(text, start, end, start, end, false, end)
        }
        return if (exact > 0f) exact else paint.measureText(text, start, end)
    }

    /**
     * [text] with the places where Chromium ends a line and Android does not, to give to [breakLines]. The same
     * object when it has none. [runs] are the fonts of a text in several.
     */
    fun lineText(text: String, runs: List<BakeFontRun>?): String =
        withSignBreaks(if (runs == null) withExplicitHyphenBreaks(text) else text, Build.VERSION.SDK_INT)

    /** [runs] of [text] at their offsets in [lineText]. The same object when the text is the same. */
    fun lineRuns(text: String, lineText: String, runs: List<BakeFontRun>): List<BakeFontRun> {
        if (lineText === text) return runs
        val offsets = offsetsWithSignBreaks(text, lineText, IntArray(runs.size * 2) { i ->
            val run = runs[i / 2]
            (if (i % 2 == 0) run.start else run.end).coerceIn(0, text.length)
        })
        return runs.mapIndexed { i, run -> run.copy(start = offsets[i * 2], end = offsets[i * 2 + 1]) }
    }

    /** [runs] of [lineText] when the characters added to break lines are taken out from [from] on. */
    fun runsWithoutBreaks(lineText: String, from: Int, runs: List<BakeFontRun>): List<BakeFontRun> {
        if (nextLineBreakMark(lineText, from, lineText.length) == lineText.length) return runs
        fun moved(offset: Int) = offset - (from until offset).count { isLineBreakMark(lineText, it) }
        return runs.map { it.copy(start = moved(it.start), end = moved(it.end)) }
    }

    /**
     * Breaks [text] into the lines of a box of [widthUnits]. [paint] has the size in device pixels. The layout's
     * positions are in its own pixels, which [atLayoutSize] turns into device pixels. The offsets need no change.
     */
    fun breakLines(
        text: CharSequence,
        paint: TextPaint,
        widthUnits: Int,
        density: Float,
        whole: Boolean,
        configure: StaticLayout.Builder.() -> Unit = {},
    ): StaticLayout = atLayoutSize(paint, density) {
        val box = max(1, (widthUnits / 64.0 * PX_PER_DP / density).roundToInt())
        val width = if (whole) max(box, ceil(Layout.getDesiredWidth(text, paint)).toInt()) else box
        StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setIncludePad(false)
            .apply(configure)
            .build()
    }

    /** Runs [block] with [paint] at the size [breakLines] uses. It gets the device pixels of one layout pixel. */
    inline fun <T> atLayoutSize(paint: TextPaint, density: Float, block: (toPx: Float) -> T): T {
        val size = paint.textSize
        paint.textSize = size * PX_PER_DP / density
        try {
            return block(density / PX_PER_DP)
        } finally {
            paint.textSize = size
        }
    }
}
