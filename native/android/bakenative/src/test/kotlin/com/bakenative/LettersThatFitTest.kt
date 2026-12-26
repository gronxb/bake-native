package com.bakenative

import android.icu.text.BreakIterator
import android.text.TextPaint
import java.text.CharacterIterator
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.log2
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A text is cut at the same letter as by a search that halves it, from any guess. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LettersThatFitTest {
    /** The search as it was before the guess of Android. It asks for the width of about six parts of a title. */
    private fun byHalving(text: String, fits: (end: Int) -> Boolean): Int {
        val letters = BreakIterator.getCharacterInstance()
        letters.setText(text)
        var kept = letters.following(0)
        var tooLong = text.length + 1
        while (true) {
            val middle = (kept + tooLong) / 2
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

    private val words = mapOf(
        "Latin" to listOf("AVATAR", "To", "Yes,", "office", "affluent", "fjord", "Wave", "list", "l'eau", "12-34"),
        "Korean" to listOf("\ud55c\uad6d\uc5b4", "\uc0c1\ud488", "\ubaa9\ub85d\uc744", "\u1112\u1161\u11ab\u1100\u1173\u11af", "\uac00\u11a8"),
        "emoji" to listOf(
            "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66", "\ud83d\udc4d\ud83c\udffd",
            "\ud83c\uddf0\ud83c\uddf7\ud83c\uddef\ud83c\uddf5", "1\ufe0f\u20e3", "\u2764\ufe0f",
        ),
        "marks" to listOf("e\u0301\u0302a", "n\u0303o", "\u0915\u094d\u0937\u093f", "\u0e01\u0e33\u0e49", "a\u0323\u0307"),
        "right to left" to listOf(
            "\u05e9\u05dc\u05d5\u05dd", "\u05dc\u05db\u05dc", "\u0633\u0644\u0627\u0645", "\u0645\u0631\u062d\u0628\u0627", "\u0644\u0644\u0643\u0644",
        ),
    )

    private fun titles(): List<Pair<String, String>> {
        val random = Random(20261227)
        fun title(from: List<String>) = List(random.nextInt(1, 9)) { from[random.nextInt(from.size)] }.joinToString(" ")
        val alone = words.flatMap { (name, some) -> List(40) { name to title(some) } }
        return alone + List(80) { "mixed" to title(words.values.flatten()) }
    }

    /** The widths are those of the paint that draws. The narrowest is less than any letter, and less than nothing. */
    @Test
    fun theCutIsWhereHalvingFindsIt() {
        val wrong = mutableMapOf<String, MutableList<String>>()
        val cuts = mutableMapOf<String, Int>()
        var checked = 0
        var questions = 0
        var most = 0
        for (spacing in listOf(0f, 0.1f, -0.05f)) {
            val paint = TextPaint().apply { textSize = 1024f; letterSpacing = spacing }
            for ((kind, text) in titles()) for (limit in listOf(-300f, 0f, 90f, 700f, 2100f, 3333f, 6400f, 19000f)) {
                fun width(end: Int) = paint.drawnAdvance(text, 0, end)
                fun fits(end: Int) = ceil(width(end)) <= limit
                fun shown(end: Int): String {
                    val next = BreakIterator.getCharacterInstance().run { setText(text); following(end) }
                    return "$end (${width(end)} wide, ${if (next < 0) "the end" else "with one letter more ${width(next)}"})"
                }
                val expected = byHalving(text, ::fits)
                val guess = paint.getOffsetForAdvance(text, 0, text.length, 0, text.length, false, limit)
                var asked = 0
                val found = lettersThatFit(text, guess) { end ->
                    asked += 1
                    fits(end)
                }
                checked += 1
                cuts.merge(kind, 1, Int::plus)
                questions += asked
                most = maxOf(most, asked)
                if (found != expected) {
                    wrong.getOrPut(kind) { mutableListOf() } +=
                        "spacing $spacing, limit $limit, guess $guess: ${shown(found)}, by halving ${shown(expected)}, of \"$text\""
                }
            }
        }
        println("$checked cuts, $questions widths asked for after the guess, at most $most for one")
        val report = wrong.map { (kind, some) -> "$kind: ${some.size} of ${cuts[kind]} differ\n${some.take(12).joinToString("\n")}" }
        assertTrue(report.joinToString("\n"), wrong.isEmpty())
    }

    /** The end found, with no more questions than a search that halves may ask, and three. */
    private fun foundSoon(name: String, text: String, letters: Int, guess: Int, fits: (end: Int) -> Boolean): Int {
        val allowed = 3 + 2 * log2(letters.toFloat())
        var asked = 0
        return lettersThatFit(text, guess) { end ->
            asked += 1
            if (asked > allowed) fail("$name, guess $guess: more than $allowed widths asked for")
            fits(end)
        }
    }

    /** Android guesses with the first font, so with a second one the guess is far off. */
    @Test
    fun aGuessFarOffInALongTextOfTwoFontsAsksForFewWidths() {
        val text = "Long message ".repeat(385).take(LONG)
        val half = LONG / 2
        fun paint(size: Float) = TextPaint().apply { textSize = size }
        for ((name, first, rest) in listOf(Triple("small, then large", 16f, 48f), Triple("large, then small", 48f, 16f))) {
            val start = paint(first)
            val end = paint(rest)
            fun advance(to: Int) = start.drawnAdvance(text, 0, minOf(to, half)) +
                if (to > half) end.drawnAdvance(text, half, to) else 0f
            var farthest = 0
            for (part in listOf(0.01f, 0.2f, 0.5f, 0.8f, 0.99f)) {
                val limit = advance(LONG) * part
                val guess = start.getOffsetForAdvance(text, 0, LONG, 0, LONG, false, limit)
                val found = foundSoon("$name, $part of the width", text, LONG, guess) { ceil(advance(it)) <= limit }
                assertEquals("$name, $part of the width", byHalving(text) { ceil(advance(it)) <= limit }, found)
                farthest = maxOf(farthest, abs(found - guess))
            }
            assertTrue("SETUP: $name, a guess is far off, by $farthest letters", farthest > 500)
        }
    }

    @Test
    fun everyGuessInALongTextAsksForFewWidths() {
        for ((letter, count) in listOf("a" to LONG, "e\u0301" to LONG / 2)) {
            val text = letter.repeat(count)
            for (room in listOf(0, 1, 2, count / 3, count - 1, count)) for (guess in 0..text.length) {
                val found = foundSoon("$count letters, room for $room", text, count, guess) { it <= room * letter.length }
                assertEquals("$count letters, room for $room, guess $guess", maxOf(room, 1) * letter.length, found)
            }
        }
    }

    @Test
    fun aThreadKeepsOneIteratorAndNoText() {
        val before = Locale.getDefault()
        try {
            Locale.setDefault(Locale.US)
            val ends = LetterEnds.ofThisThread()
            assertEquals(3, lettersThatFit("abcdef", 5) { it <= 3 })
            assertSame("the same one for the next text", ends, LetterEnds.ofThisThread())
            assertEquals("no text is left in it", CharacterIterator.DONE, ends.text.first())
            assertEquals("no text is left in it", 0, ends.text.endIndex)
            runCatching { lettersThatFit("abcdef", 5) { check(it < 0) { "a width cannot be asked for" }; true } }
            assertEquals("not after a failure either", 0, ends.text.endIndex)
            Locale.setDefault(Locale.KOREA)
            assertNotSame("another locale", ends, LetterEnds.ofThisThread())
            assertEquals(Locale.KOREA, LetterEnds.ofThisThread().locale)
        } finally {
            Locale.setDefault(before)
        }
    }

    private companion object {
        /** The characters of a long message on one line. */
        const val LONG = 5000
    }
}
