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
    /**
     * Lines are broken at this many times the size in device pixels. A StaticLayout takes a whole number of pixels,
     * and a box can be any number of 1/64 device pixel. So one pixel of the layout is one such step, and no box is
     * rounded. A coarser layout would have to round: down cuts a word that fits, up keeps a line that is too wide.
     */
    const val LAYOUT_SCALE = 64

    /**
     * The widest box, in pixels of the layout: 262,144 device pixels. Up to here a `Float`, which Android uses for
     * the places in a line, holds every whole number. A text in a wider box is broken at this width.
     */
    const val MAX_LAYOUT_PX = 1 shl 24

    /**
     * A line can be this many steps of 1/64 device pixel wider than its box, as in Chromium, whose `AvailableWidthToFit`
     * is the width of the box and one `LayoutUnit`. In the core this is `LAYOUT_UNIT` in `break_lines` (`bake-text`),
     * which still counts it in CSS px (#1112).
     */
    const val FIT_STEPS = 1

    /** A text this much wider than its box still stays whole. */
    const val SLACK_DP = 0.05f

    /**
     * [px] in steps of 1/64 device pixel, Chromium's `LayoutUnit` and the grid the core puts boxes on. A box of no width
     * is one step: no letter is that narrow, so it gets the lines of a box of 0 px. Android cuts long words in both.
     */
    fun widthUnits(px: Double): Int = max(1, (px * 64.0).roundToInt())

    /** True when only the text's own line breaks end its lines. */
    fun staysWhole(widestPx: Float, widthUnits: Int, density: Float, slackDp: Float = SLACK_DP): Boolean =
        ceil(widestPx.toDouble() * 64.0) <= widthUnits + slackDp * density * 64.0

    /**
     * The widest line of [text] in device pixels when only its own line breaks end its lines, for the size and font of
     * [paint]. It is measured at the size [breakLines] uses. Android rounds the width of each letter to 1/256 px of the
     * size it measures at, so at another size a word could be wider than the box it was measured for. A text that is one
     * line is shaped into [lines], and drawn from there.
     */
    fun widestLinePx(
        text: String,
        paint: TextPaint,
        runs: List<BakeFontRun>?,
        lines: BakeTextLines?,
    ): Float = atLayoutSize(paint) {
        val face = paint.typeface
        var widest = 0f
        var start = 0
        while (start < text.length) {
            var end = start
            while (end < text.length && text[end] != '\n' && text[end] != '\r') end++
            if (end > start) {
                var width = 0f
                if (runs == null) {
                    val whole = start == 0 && end == text.length
                    width = advance(text, start, end, paint, if (whole) lines?.line(text, paint) else null)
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
        if (runs != null) paint.typeface = face
        widest / LAYOUT_SCALE
    }

    /** The width of a part of [text] at the size that [paint] has. [line] is the shaped line of the whole text, if there is one. */
    fun advance(text: String, start: Int, end: Int, paint: TextPaint, line: Any?): Float {
        val exact = if (Build.VERSION.SDK_INT >= 29 && line != null) {
            Text29.width(line, end)
        } else {
            Q444Tally.width(paint).getRunAdvance(text, start, end, start, end, false, end)
        }
        return if (exact > 0f) exact else Q444Tally.width(paint).measureText(text, start, end)
    }

    /**
     * Breaks [text] into the lines of a box of [widthUnits], or only at its own line breaks when it stays [whole].
     * The layout is wider than the box by [FIT_STEPS], for the lines that Chromium keeps.
     * [paint] has the size in device pixels. The layout's positions are in its own pixels, [LAYOUT_SCALE] for each
     * device pixel. The offsets need no change. Inline, so that [configure] is no object.
     */
    inline fun breakLines(
        text: CharSequence,
        paint: TextPaint,
        widthUnits: Int,
        whole: Boolean,
        configure: StaticLayout.Builder.() -> Unit = {},
    ): StaticLayout = atLayoutSize(paint) {
        val box = min(widthUnits, MAX_LAYOUT_PX - FIT_STEPS) + FIT_STEPS
        // Android adds up the letters once here and once to break the lines. For a very long text the sums differ.
        val width = if (whole) max(box, ceil(Q444Tally.desiredWidth(text, paint) * 1.001f).toInt()) else box
        Q444Tally.layout(text, 0, text.length, paint, width)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setIncludePad(false)
            .apply(configure)
            .build()
    }

    /** Runs [block] with [paint] at the size [breakLines] uses. */
    inline fun <T> atLayoutSize(paint: TextPaint, block: () -> T): T {
        val size = paint.textSize
        paint.textSize = size * LAYOUT_SCALE
        try {
            return block()
        } finally {
            paint.textSize = size
        }
    }
}
