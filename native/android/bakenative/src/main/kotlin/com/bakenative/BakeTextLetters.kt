package com.bakenative

import android.icu.lang.UCharacter
import android.icu.lang.UCharacter.JoiningType
import android.icu.lang.UProperty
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

/** A joined word of up to so many characters, marks included, is looked at letter by letter. The longest words of a language are shorter. */
internal const val JOINED_WORD = 32

/** True when the letters on both sides of [at] join, as in an Arabic word. So the one before is drawn narrower than at an end. */
internal fun joinsAt(text: String, at: Int): Boolean {
    // No letter of a joining script comes before U+0600.
    if (at <= 0 || at >= text.length || text[at] < '\u0600') return false
    fun type(letter: Int) = UCharacter.getIntPropertyValue(letter, UProperty.JOINING_TYPE)
    val next = type(text.codePointAt(at))
    if (next != JoiningType.DUAL_JOINING && next != JoiningType.RIGHT_JOINING && next != JoiningType.JOIN_CAUSING) return false
    var end = at
    while (end > 0) {
        val letter = text.codePointBefore(end)
        val before = type(letter)
        if (before != JoiningType.TRANSPARENT) {
            return before == JoiningType.DUAL_JOINING || before == JoiningType.LEFT_JOINING || before == JoiningType.JOIN_CAUSING
        }
        end -= Character.charCount(letter)
    }
    return false
}

/**
 * The end of the longest part of [text], from its first letter on, that [fits]. The first letter stays also when it does not
 * fit, as in Chromium. The answer is the same for every [guess]. The exception: inside a joined word of more than
 * [JOINED_WORD] characters, marks included, it can be a shorter part that fits.
 *
 * A longer part is wider, but not where it ends inside a joined word: with one letter more, the letter before gets its
 * narrower form. So the search first looks only at ends where no letters join. It starts at the one around [guess] and takes
 * two steps of one. A guess can be far off, for example in a text of several fonts, so what is left after them is halved.
 * Then it looks inside the word that did not fit, from its end. A word longer than [JOINED_WORD] is halved first.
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
        var insideWord = false
        while (kept < text.length) {
            var end = when {
                insideWord && tooLong - kept <= JOINED_WORD -> letters.preceding(tooLong)
                target >= text.length -> text.length
                letters.isBoundary(target) -> target
                else -> letters.preceding(target)
            }
            if (insideWord) {
                if (end <= kept) end = letters.preceding(tooLong)
                if (end <= kept) break
            } else {
                while (end > kept && joinsAt(text, end)) end = letters.preceding(end)
                if (end <= kept) {
                    end = letters.following(kept)
                    while (joinsAt(text, end)) end = letters.following(end)
                }
                if (end >= tooLong) {
                    if (letters.following(kept) >= tooLong) break
                    insideWord = true
                    target = (kept + tooLong) / 2
                    continue
                }
            }
            if (fits(end)) kept = end else tooLong = end
            target = when {
                insideWord || steps++ >= 2 -> (kept + tooLong) / 2
                tooLong > text.length -> kept
                else -> tooLong - 1
            }
        }
        return kept
    } finally {
        ends.text.setText("")
    }
}
