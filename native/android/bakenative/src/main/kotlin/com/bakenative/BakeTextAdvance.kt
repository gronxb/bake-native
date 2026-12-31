package com.bakenative

import android.graphics.Paint

// Keep at most 16 KiB of advances on each measuring or drawing thread.
private const val MAX_CACHED_WIDTHS = 4096
private val widthsOfThread = ThreadLocal<FloatArray>()

/**
 * True when a part of `this[start, end)` can run from right to left: letters of such a script, or a character that
 * sets the direction. False for a left-to-right mark alone, and for emoji.
 */
internal fun CharSequence.canRunFromRightToLeft(start: Int, end: Int): Boolean {
    for (i in start until end) {
        val c = this[i]
        if (c < '\u0590') continue
        val found = when (c) {
            in '\u0590'..'\u08ff', in '\ufb1d'..'\ufdff', in '\ufe70'..'\ufeff' -> true
            '\u200f', in '\u202a'..'\u202e', in '\u2066'..'\u2069' -> true
            // The first halves of U+10800..U+10FFF and U+1E800..U+1EFFF.
            '\ud802', '\ud803', '\ud83a', '\ud83b' -> true
            else -> false
        }
        if (found) return true
    }
    return false
}

/**
 * How far `Canvas.drawText` moves on when it draws `text[start, end)`, in pixels that are not rounded. For a text
 * without inline content; with it, the core gives the direction of each part.
 *
 * `getRunAdvance` shapes everything in one direction, which joins and kerns the letters of the other direction in
 * reverse order (#1086). `getTextWidths` finds the directions as `drawText` does.
 */
internal fun Paint.drawnAdvance(text: CharSequence, start: Int, end: Int): Float {
    if (!text.canRunFromRightToLeft(start, end)) return getRunAdvance(text, start, end, start, end, false, end)
    val count = end - start
    val widths = widthsOfThread.get()?.takeIf { it.size >= count }
        ?: FloatArray(maxOf(count, 64)).also { if (count <= MAX_CACHED_WIDTHS) widthsOfThread.set(it) }
    getTextWidths(text, start, end, widths)
    var advance = 0f
    for (i in 0 until count) advance += widths[i]
    return advance
}
