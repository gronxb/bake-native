package com.bakenative

import android.icu.text.BreakIterator

/**
 * The end of the longest part of [text], from its first letter on, that [fits]. A letter is what the reader sees as
 * one: with its marks, or an emoji of several characters. The first one stays also when it does not fit, as in
 * Chromium. A longer part is never narrower, so [fits] is asked about a few parts only.
 */
internal inline fun lettersThatFit(text: String, fits: (end: Int) -> Boolean): Int {
    if (text.isEmpty()) return 0
    val letters = BreakIterator.getCharacterInstance()
    letters.setText(text)
    val first = letters.following(0)
    var kept = first
    var tooLong = text.length + 1
    while (true) {
        val middle = (kept + tooLong) / 2
        // The last letter's end up to the middle, or the next one's when that is known already.
        var end = when {
            middle >= text.length -> text.length
            letters.isBoundary(middle) -> middle
            else -> letters.preceding(middle)
        }
        if (end <= kept) end = if (kept == text.length) return kept else letters.following(kept)
        if (end >= tooLong) return kept
        if (fits(end)) kept = end else tooLong = end
    }
}
