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
 * stays also when it does not fit, as in Chromium. The search starts at the letter around [guess] and goes on from there in
 * the direction that is needed, so a wrong guess costs questions and changes no result.
 */
internal inline fun lettersThatFit(text: String, guess: Int, fits: (end: Int) -> Boolean): Int {
    if (text.isEmpty()) return 0
    val ends = LetterEnds.ofThisThread()
    val letters = ends.iterator
    ends.text.setText(text)
    letters.setText(ends.text)
    try {
        val first = letters.following(0)
        var end = when {
            guess <= first -> first
            guess >= text.length -> text.length
            letters.isBoundary(guess) -> guess
            else -> letters.preceding(guess)
        }
        if (end > first && !fits(end)) {
            do end = letters.preceding(end) while (end > first && !fits(end))
        } else {
            while (end < text.length) {
                val next = letters.following(end)
                if (!fits(next)) break
                end = next
            }
        }
        return end
    } finally {
        ends.text.setText("")
    }
}
