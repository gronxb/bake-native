package com.bakenative

import android.icu.text.BreakIterator
import java.text.StringCharacterIterator
import java.util.Locale

/**
 * Where the letters of a text end. A letter is what the reader sees as one: with its marks, or an emoji of several
 * characters. Android makes a new iterator slowly, so each thread keeps one, for the [locale] it was made in.
 */
internal class LetterEnds(val locale: Locale) {
    /** Holds the text only while it is searched. */
    val text = StringCharacterIterator("")
    val iterator: BreakIterator = BreakIterator.getCharacterInstance(locale)

    companion object {
        private val ofThread = ThreadLocal<LetterEnds>()

        fun ofThisThread(): LetterEnds {
            val locale = Locale.getDefault()
            return ofThread.get()?.takeIf { it.locale == locale } ?: LetterEnds(locale).also(ofThread::set)
        }
    }
}

/**
 * The end of the part of [text], from its first letter on, that [fits] and does not with one letter more. The first letter
 * stays also when it does not fit, as in Chromium. The search starts at the letter around [guess] and takes two steps of
 * one letter. A guess can be far off, for example in a text of several fonts, so what is left after them is halved.
 */
internal inline fun lettersThatFit(text: String, guess: Int, fits: (end: Int) -> Boolean): Int {
    if (text.isEmpty()) return 0
    val ends = LetterEnds.ofThisThread()
    val letters = ends.iterator
    ends.text.setText(text)
    letters.setText(ends.text)
    try {
        // The longest part known to fit, and the shortest known not to. The second starts behind the text: not known.
        var kept = letters.following(0)
        var tooLong = text.length + 1
        var target = guess.coerceAtLeast(kept)
        var steps = 0
        while (kept < text.length) {
            var end = when {
                target >= text.length -> text.length
                letters.isBoundary(target) -> target
                else -> letters.preceding(target)
            }
            if (end <= kept) end = letters.following(kept)
            if (end >= tooLong) break
            if (fits(end)) kept = end else tooLong = end
            target = when {
                steps++ >= 2 -> (kept + tooLong) / 2
                tooLong > text.length -> kept
                else -> tooLong - 1
            }
        }
        return kept
    } finally {
        ends.text.setText("")
    }
}
