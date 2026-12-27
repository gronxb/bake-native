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

/**
 * A text is cut behind a letter that fits and does not with one letter more, from any guess. Without letters that run from
 * right to left there is one such place, and a search that halves finds it too.
 */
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
        RIGHT_TO_LEFT to listOf(
            "\u05e9\u05dc\u05d5\u05dd", "\u05dc\u05db\u05dc", "\u0633\u0644\u0627\u0645", "\u0645\u0631\u062d\u0628\u0627", "\u0644\u0644\u0643\u0644",
        ),
    )

    private fun titles(): List<Pair<String, String>> {
        val random = Random(20261227)
        fun title(from: List<String>) = List(random.nextInt(1, 9)) { from[random.nextInt(from.size)] }.joinToString(" ")
        val alone = words.flatMap { (name, some) -> List(40) { name to title(some) } }
        return alone + List(80) { MIXED to title(words.values.flatten()) }
    }

    private fun letterAfter(text: String, end: Int) = BreakIterator.getCharacterInstance().run { setText(text); following(end) }

    private fun letterBefore(text: String, end: Int) = BreakIterator.getCharacterInstance().run { setText(text); preceding(end) }

    private fun runsFromRightToLeft(text: String) = text.any {
        val direction = Character.getDirectionality(it)
        direction == Character.DIRECTIONALITY_RIGHT_TO_LEFT || direction == Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC
    }

    /** The rule. The first letter stays also when it does not fit, as in Chromium. */
    private fun keepsTheRule(text: String, end: Int, fits: (end: Int) -> Boolean): Boolean {
        val first = letterAfter(text, 0)
        val isLetterEnd = end == text.length || end >= first && letterAfter(text, letterBefore(text, end)) == end
        return isLetterEnd && (end == first || fits(end)) && (end == text.length || !fits(letterAfter(text, end)))
    }

    private class Checked {
        /** By the kind of the text, all cuts and those that are wrong. */
        val cuts = mutableMapOf<String, Int>()
        val wrong = mutableMapOf<String, MutableList<String>>()

        /** Cuts of mixed texts, by whether they have letters that run from right to left. */
        val mixed = mutableMapOf<Boolean, Int>()

        override fun toString() =
            wrong.map { (kind, some) -> "$kind: ${some.size} of ${cuts[kind]} are wrong\n${some.take(12).joinToString("\n")}" }.joinToString("\n")
    }

    /**
     * Cuts every title at every limit with [search], which gives null for a cut that is not to be checked. The widths are those
     * of the paint that draws. The narrowest limit is less than any letter, and less than nothing.
     */
    private fun cutAll(search: (text: String, guess: Int, fits: (end: Int) -> Boolean) -> Int?): Checked {
        val checked = Checked()
        for (spacing in listOf(0f, 0.1f, -0.05f)) {
            val paint = TextPaint().apply { textSize = 1024f; letterSpacing = spacing }
            for ((kind, text) in titles()) for (limit in listOf(-300f, 0f, 90f, 700f, 2100f, 3333f, 6400f, 19000f)) {
                fun width(end: Int) = paint.drawnAdvance(text, 0, end)
                fun fits(end: Int) = ceil(width(end)) <= limit
                fun shown(end: Int) = "$end (${width(end)} wide, " +
                    if (end >= text.length) "the end)" else "with one letter more ${width(letterAfter(text, end))})"
                val guess = paint.getOffsetForAdvance(text, 0, text.length, 0, text.length, false, limit)
                val found = search(text, guess, ::fits) ?: continue
                val rightToLeft = runsFromRightToLeft(text)
                checked.cuts.merge(kind, 1, Int::plus)
                if (kind == MIXED) checked.mixed.merge(rightToLeft, 1, Int::plus)
                val halved = byHalving(text, ::fits)
                if (keepsTheRule(text, found, ::fits) && (rightToLeft || found == halved)) continue
                checked.wrong.getOrPut(kind) { mutableListOf() } +=
                    "spacing $spacing, limit $limit, guess $guess: ${shown(found)}, by halving ${shown(halved)}, of \"$text\""
            }
        }
        return checked
    }

    @Test
    fun theLastLetterFitsAndOneMoreDoesNot() {
        val checked = cutAll { text, guess, fits -> lettersThatFit(text, guess, fits) }
        assertTrue("$checked", checked.wrong.isEmpty())
        // 40 titles of each kind and 80 mixed ones, with 3 letter spacings and 8 limits.
        assertEquals(words.keys.associateWith { 960 } + (MIXED to 1920), checked.cuts)
        assertEquals("mixed titles of both directions, ${checked.mixed}", setOf(true, false), checked.mixed.keys)
    }

    /** The test above sees each wrong cut of these two searches, in every kind of text. */
    @Test
    fun aLetterLessAndALetterMoreAreWrong() {
        val less = cutAll { text, guess, fits ->
            lettersThatFit(text, guess, fits).takeIf { it > letterAfter(text, 0) }?.let { letterBefore(text, it) }
        }
        val more = cutAll { text, guess, fits ->
            lettersThatFit(text, guess, fits).takeIf { it < text.length }?.let { letterAfter(text, it) }
        }
        for ((name, checked) in listOf("a letter less" to less, "a letter more" to more)) {
            assertEquals("$name: every kind is cut", words.keys + MIXED, checked.cuts.keys)
            assertEquals("$name: every cut is wrong", checked.cuts, checked.wrong.mapValues { it.value.size })
        }
    }

    /**
     * An Arabic letter is narrower where it joins the next one, so four letters of this word are wider than all five. Chromium
     * 159.0.8154.6 shows five where they fit and four do not: measured with `nowrap` at 64px in Times New Roman and Segoe UI,
     * three texts that start with the word, in both directions.
     */
    @Test
    fun aWordNarrowerThanItsPartStaysWhole() {
        val text = "\u0645\u0631\u062d\u0628\u0627 \u0645\u0631\u062d\u0628\u0627"
        val limit = 2100f
        val paint = TextPaint().apply { textSize = 1024f }
        val widths = (1..6).map { paint.drawnAdvance(text, 0, it) }
        val fitting = widths.map { ceil(it) <= limit }.drop(2)
        assertEquals("SETUP: 3 and 5 letters fit, 4 and 6 do not, $widths", listOf(true, false, true, false), fitting)
        // Android guesses with the first font, so in a text of several fonts each of these can be the guess.
        val found = (0..text.length).map { guess -> lettersThatFit(text, guess) { ceil(paint.drawnAdvance(text, 0, it)) <= limit } }
        assertEquals("for each guess, $widths", List(text.length + 1) { 5 }, found)
    }

    /** The answer says nothing about the guess: it is the longest part that fits, in every kind of text. */
    @Test
    fun everyGuessFindsTheLongestPartThatFits() {
        val wrong = mutableListOf<String>()
        var otherThanHalving = 0
        for (spacing in listOf(0f, 0.1f, -0.05f)) {
            val paint = TextPaint().apply { textSize = 1024f; letterSpacing = spacing }
            for ((kind, text) in titles()) {
                val widths = FloatArray(text.length + 1) { ceil(paint.drawnAdvance(text, 0, it)) }
                val ends = generateSequence(letterAfter(text, 0)) { end -> if (end < text.length) letterAfter(text, end) else null }.toList()
                for (limit in listOf(-300f, 0f, 90f, 700f, 2100f, 3333f, 6400f, 19000f)) {
                    val longest = ends.lastOrNull { widths[it] <= limit } ?: ends.first()
                    if (byHalving(text) { widths[it] <= limit } != longest) otherThanHalving++
                    val found = (0..text.length + 1).groupBy { guess -> lettersThatFit(text, guess) { widths[it] <= limit } }
                    if (found.keys != setOf(longest)) wrong += "$kind, spacing $spacing, limit $limit: $longest, by guess $found, of \"$text\""
                }
            }
        }
        assertTrue("${wrong.size} are wrong\n${wrong.take(12).joinToString("\n")}", wrong.isEmpty())
        assertTrue("SETUP: a search that takes a longer part for a wider one is wrong for some", otherThanHalving > 0)
    }

    /** One joined word as long as a message, for every guess. The answer stays a cut by the rule, after few questions. */
    @Test
    fun aLongJoinedWordAsksForFewWidths() {
        val count = 640
        val text = "\u0628".repeat(count)
        for (room in listOf(0, 1, 2, 300, count - 1, count)) for (guess in 0..count step 7) {
            var asked = 0
            val found = lettersThatFit(text, guess) { asked++; it <= room }
            assertEquals("room for $room, guess $guess", maxOf(room, 1), found)
            assertTrue("room for $room, guess $guess: $asked widths", asked <= JOINED_WORD + 10)
        }
    }

    @Test
    fun lettersJoinInsideAWordOnly() {
        // Between beh and alef, also with a mark or a joiner between them. Not behind alef, a space or a non-joiner.
        for ((text, joined) in listOf(
            "\u0628\u0627" to setOf(1), "\u0628\u064e\u0627" to setOf(2), "\u0628\u200d\u0627" to setOf(2),
            "\u0627\u0628" to emptySet(), "\u0628 \u0628" to emptySet(), "\u0628\u200c\u0628" to emptySet(),
            "ab" to emptySet(), "\u05d0\u05d1" to emptySet(), "\u0628a" to emptySet(), "a\u0628" to emptySet(),
            "\ud55c\uae00" to emptySet(), "\u0645\u0631\u062d\u0628\u0627" to setOf(1, 3, 4),
        )) {
            val ends = generateSequence(0) { end -> if (end < text.length) letterAfter(text, end) else null }
            assertEquals(text, joined, ends.filter { joinsAt(text, it) }.toSet())
        }
    }

    /** Never to land. How many widths the search asks for with Android's own guess. */
    @Test
    fun printTheWidthsAskedFor() {
        val paint = TextPaint().apply { textSize = 1024f }
        val asked = sortedMapOf<String, MutableList<Int>>()
        for ((kind, text) in titles()) for (limit in listOf(700f, 2100f, 3333f, 6400f)) {
            var count = 0
            if (ceil(paint.drawnAdvance(text, 0, text.length)) <= limit) continue
            val guess = paint.getOffsetForAdvance(text, 0, text.length, 0, text.length, false, limit)
            lettersThatFit(text, guess) { count++; ceil(paint.drawnAdvance(text, 0, it)) <= limit }
            asked.getOrPut(kind) { mutableListOf() } += count
        }
        for ((kind, counts) in asked) println("widths asked for, $kind: ${counts.sum()} in ${counts.size} cuts, at most ${counts.max()}")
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
        const val RIGHT_TO_LEFT = "right to left"
        const val MIXED = "mixed"

        /** The characters of a long message on one line. */
        const val LONG = 5000
    }
}
