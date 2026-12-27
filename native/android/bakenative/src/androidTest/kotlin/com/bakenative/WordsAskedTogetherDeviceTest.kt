package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The core asks for many words at once, one on each line (`widest_word.rs` in bake-core). The answer may not be narrower
 * than one of the words alone, or a word that is too wide would count as one that fits. The words are those of
 * `words_asked_together.rs` on Windows and `WordsAskedTogetherTests` on iOS.
 */
class WordsAskedTogetherDeviceTest {
    /** Arabic, Hebrew, Thai, Hindi, emoji, marks and mixed ones. Each has a character whose width the core does not know. */
    private val words = listOf(
        "سلام", "مُحَمَّد", "لا", "الله", "ﷺ", "﷽", "كـتـاب", "مستشفيات", "שָׁלוֹם", "ישראל", "צ", "สวัสดีครับ", "ที่", "น้ำ", "क्षत्रिय", "हिन्दी",
        "र्", "سلام😀", "👨‍👩‍👧שלום", "ب\u0301", "e\u0301ก", "abcب", "AVAVAVש", "10\u00A0km", "(سلام)", "١٢٣٤",
    )

    /** The width in dp as the core gets it. Without a family it asks [BakeTextMeasurer.measure], as the host's callback does. */
    private fun BakeTextMeasurer.width(text: String, families: String, size: Float, weight: Int, lines: Int): Float {
        val packed = if (families.isEmpty()) {
            measure(text, size, weight, lines, Float.POSITIVE_INFINITY)
        } else {
            measureStyled(families, text, size, weight, false, lines, Float.POSITIVE_INFINITY, FONT_SYNTHESIS_ALL)
        }
        return Float.fromBits((packed ushr 32).toInt())
    }

    @Test
    fun wordsAskedTogetherAreAsWideAsAlone() {
        val wrong = mutableListOf<String>()
        for (density in listOf(1f, 2.625f, 3f)) {
            val measurer = BakeTextMeasurer(density)
            // What the core adds to a joined answer: one step of its rounding.
            val step = 1f / (64f * density)
            for (families in listOf("", "serif", "monospace", "No Such Family")) {
                for ((size, weight) in listOf(15f to 400, 13.3f to 400, 22f to 700)) {
                    val alone = words.associateWith { measurer.width(it, families, size, weight, 1) }
                    // Each word after and before each other one: a neighbour may not change it.
                    val groups = listOf(words) + words.flatMap { first -> words.map { listOf(first, it) } }
                    for (group in groups) {
                        val together = measurer.width(group.joinToString("\n"), families, size, weight, 0)
                        val widest = group.maxOf { alone.getValue(it) }
                        if (together + step < widest) wrong += "$group '$families' $size dp $weight x$density: $together, alone $widest"
                    }
                }
            }
        }
        assertEquals("narrower together: ${wrong.size}", emptyList<String>(), wrong.take(20))
        // The check sees a word that is missing from the joined text.
        val measurer = BakeTextMeasurer(1f)
        assertTrue(measurer.width("لا\nצ", "", 15f, 400, 0) + 1f < measurer.width("مستشفيات", "", 15f, 400, 1))
    }
}
