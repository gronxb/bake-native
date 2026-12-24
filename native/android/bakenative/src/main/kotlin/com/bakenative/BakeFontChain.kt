package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.util.SparseBooleanArray

/** One font of a style's `font-family` list. */
internal class BakeListedFont(
    val family: String,
    /** The characters it may draw and has. */
    val glyphs: BakeGlyphs,
    /** False when its `unicode-range` leaves out the space. */
    val hasSpace: Boolean,
    /** The app's default font, which [BakeTypefaceCache] makes for each text. */
    val isDefault: Boolean,
    makeTypeface: () -> Typeface?,
) {
    /** Made when a text needs it. Null when the file cannot be read. */
    val typeface by lazy(LazyThreadSafetyMode.NONE, makeTypeface)
    val isUsable get() = isDefault || typeface != null
}

/** What a font of the system shows, its fallback fonts included. */
internal class BakeSystemGlyphs(typeface: Typeface) : BakeGlyphs {
    private val paint = Paint().also { it.typeface = typeface }
    private val known = SparseBooleanArray()

    override fun has(codePoint: Int): Boolean {
        if (codePoint in 0x20..0x7e) return true
        val index = known.indexOfKey(codePoint)
        if (index >= 0) return known.valueAt(index)
        return paint.hasGlyph(String(Character.toChars(codePoint))).also { known.put(codePoint, it) }
    }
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
 * A character that no listed font has stays in the first font, so Android looks for it as before: from Android 10 in
 * every font of the bundle, then in the system's.
 */
internal class BakeFontChain private constructor(
    private val fonts: List<BakeListedFont>,
    /** The CSS "first available font". It also gives the line its height. */
    private val first: Int,
    private val weight: Int,
    private val italic: Boolean,
    private val fontSynthesis: Int,
) {
    /** The answer for every text that needs only the first font. Null: the default font. */
    private val whole: BakeResolvedFont? =
        if (fonts[first].isDefault) null else BakeResolvedFont(fonts[first].family, fonts[first].typeface!!)

    /** Null when the whole text is drawn in the app's default font. */
    fun resolve(text: String): BakeResolvedFont? {
        if (fonts.size == 1) return whole
        var at = 0
        while (at < text.length) {
            val codePoint = text.codePointAt(at)
            if (fontOf(text, at, codePoint, first) != first) return split(text)
            at += Character.charCount(codePoint)
        }
        return whole
    }

    private fun fontOf(text: String, at: Int, codePoint: Int, previous: Int): Int {
        if (at > 0 && staysWithPrevious(codePoint, text.codePointBefore(at))) return previous
        for (i in fonts.indices) if (fonts[i].glyphs.has(codePoint) && fonts[i].isUsable) return i
        return first
    }

    private fun split(text: String): BakeResolvedFont {
        val runs = ArrayList<BakeFontRun>()
        var start = 0
        var current = first
        var at = 0
        while (at < text.length) {
            val codePoint = text.codePointAt(at)
            val font = fontOf(text, at, codePoint, current)
            if (font != current) {
                if (at > start) runs.add(run(text, start, at, fonts[current]))
                start = at
                current = font
            }
            at += Character.charCount(codePoint)
        }
        runs.add(run(text, start, text.length, fonts[current]))
        val base = fonts[first]
        val typeface = if (base.isDefault) BakeTypefaceCache.get(weight, italic, fontSynthesis) else base.typeface!!
        return BakeResolvedFont(base.family, typeface, runs)
    }

    private fun run(text: String, start: Int, end: Int, font: BakeListedFont) = BakeFontRun(
        start, end,
        if (font.isDefault) BakeTypefaceCache.getForText(text.substring(start, end), weight, italic, fontSynthesis)
        else font.typeface!!,
    )

    companion object {
        /** Null when none of [fonts] can be read. */
        fun of(fonts: List<BakeListedFont>, weight: Int, italic: Boolean, fontSynthesis: Int): BakeFontChain? {
            var first = fonts.indexOfFirst { it.hasSpace && it.isUsable }
            if (first < 0) first = fonts.indexOfFirst { it.isUsable }
            return if (first < 0) null else BakeFontChain(fonts, first, weight, italic, fontSynthesis)
        }
    }
}
