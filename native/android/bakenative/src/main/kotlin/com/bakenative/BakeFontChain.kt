package com.bakenative

import android.graphics.Typeface

/** One font of a style's `font-family` list. */
internal class BakeListedFont(
    val family: String,
    /** The characters it may draw and has. */
    val glyphs: BakeGlyphs,
    /** False when its `unicode-range` leaves out the space. */
    val hasSpace: Boolean,
    /** The app's default font, which [BakeTypefaceCache] makes for each text. */
    val isDefault: Boolean,
    /** True when its `unicode-range` leaves out characters that its file can have. */
    val hasRange: Boolean = false,
    makeTypeface: () -> Typeface?,
) {
    /** Made when a text needs it. Null when the file cannot be read. */
    val typeface by lazy(LazyThreadSafetyMode.NONE, makeTypeface)
    val isUsable get() = isDefault || typeface != null
}

/** True for a character that is drawn in the font of the one before it: a mark, a joiner, a line end. */
internal fun staysWithPrevious(codePoint: Int, previous: Int): Boolean {
    if (previous == 0x200d || codePoint in 0x1f3fb..0x1f3ff) return true
    return when (Character.getType(codePoint).toByte()) {
        Character.NON_SPACING_MARK, Character.ENCLOSING_MARK, Character.COMBINING_SPACING_MARK, Character.FORMAT,
        Character.CONTROL, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR,
        -> true
        else -> false
    }
}

/**
 * The fonts of one style in the order the core gives them. Each character takes the first one that has it.
 *
 * A character that no listed font has stays in the first font, so Android looks for it in the app's default font, when
 * that is attached to the first one, and then in the system's. A first font with a `unicode-range` could draw it itself,
 * so there it goes to the default font. A font of the app that is not named is never used.
 */
internal class BakeFontChain private constructor(
    private val fonts: List<BakeListedFont>,
    /** The CSS "first available font". It also gives the line its height. */
    private val first: Int,
    private val weight: Int,
    private val italic: Boolean,
    private val fontSynthesis: Int,
) {
    /** The font of a character that no font of the list has. */
    private val rest = if (fonts[first].hasRange) fonts.indexOfFirst { it.isDefault } else first

    /** The answer for every text that needs only the first font. Null: the default font. */
    private val whole: BakeResolvedFont? =
        if (fonts[first].isDefault) null else BakeResolvedFont(fonts[first].family, fonts[first].typeface!!)

    /** The CSS "first available font". Null when no font of the list may draw a space: then it is the default font. */
    val firstAvailable: BakeListedFont? get() = fonts[first].takeIf { it.hasSpace }

    /** The font of the sign of a cut text, whose character is [codePoint]. Null: the app's default font. */
    fun signTypeface(codePoint: Int): Typeface? {
        val font = fonts.firstOrNull { it.glyphs.has(codePoint) && it.isUsable } ?: firstAvailable
        return if (font == null || font.isDefault) null else font.typeface
    }

    /** The fonts of the part from [from] to [to]. Null when all of it is drawn in the app's default font. */
    fun resolve(text: CharSequence, from: Int, to: Int): BakeResolvedFont? {
        if (fonts.size == 1) return whole
        var at = from
        while (at < to) {
            val codePoint = Character.codePointAt(text, at)
            if (fontOf(text, from, at, codePoint, first) != first) return split(text, from, to)
            at += Character.charCount(codePoint)
        }
        return whole
    }

    private fun fontOf(text: CharSequence, from: Int, at: Int, codePoint: Int, previous: Int): Int {
        if (at > from && staysWithPrevious(codePoint, Character.codePointBefore(text, at))) return previous
        for (i in fonts.indices) if (fonts[i].glyphs.has(codePoint) && fonts[i].isUsable) return i
        return rest
    }

    private fun split(text: CharSequence, from: Int, to: Int): BakeResolvedFont {
        val runs = ArrayList<BakeFontRun>()
        var start = from
        var current = first
        var at = from
        while (at < to) {
            val codePoint = Character.codePointAt(text, at)
            val font = fontOf(text, from, at, codePoint, current)
            if (font != current) {
                if (at > start) runs.add(run(start, at, fonts[current]))
                start = at
                current = font
            }
            at += Character.charCount(codePoint)
        }
        runs.add(run(start, to, fonts[current]))
        val base = fonts[first]
        val typeface = if (base.isDefault) BakeTypefaceCache.get(weight, italic, fontSynthesis) else base.typeface!!
        return BakeResolvedFont(base.family, typeface, runs)
    }

    private fun run(start: Int, end: Int, font: BakeListedFont) = BakeFontRun(
        start, end,
        if (font.isDefault) BakeTypefaceCache.get(weight, italic, fontSynthesis)
        else font.typeface!!,
    )

    companion object {
        /** The first [named] of [fonts] are in the list of the text. Null when none of those can be read. */
        fun of(fonts: List<BakeListedFont>, named: Int, weight: Int, italic: Boolean, fontSynthesis: Int): BakeFontChain? {
            val list = fonts.subList(0, named)
            var first = list.indexOfFirst { it.hasSpace && it.isUsable }
            if (first < 0) first = list.indexOfFirst { it.isUsable }
            return if (first < 0) null else BakeFontChain(fonts, first, weight, italic, fontSynthesis)
        }
    }
}
