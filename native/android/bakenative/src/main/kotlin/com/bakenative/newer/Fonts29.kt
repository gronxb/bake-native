package com.bakenative.newer

import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import androidx.annotation.RequiresApi
import com.bakenative.BakeFontBytes
import com.bakenative.BakeFontFaceRule
import com.bakenative.BakeFontFile
import com.bakenative.BakeFontMatch
import com.bakenative.BakeLastFont
import com.bakenative.UnsynthesizedStyle
import java.nio.ByteBuffer

/** Typefaces from the shared bytes of font files, with the app's default font behind them, which only Android 10 can attach. */
@RequiresApi(29)
internal object Fonts29 {
    private const val FAKE_BOLD = 700

    /** As `Typeface.createFromFile` makes it: the style of the file, with the system's fallback fonts. */
    @JvmStatic
    fun typeface(bytes: ByteBuffer): Typeface {
        val font = Font.Builder(bytes).build()
        return builder(font, emptyList(), null).setStyle(font.style).build()
    }

    /**
     * The font in any weight and slant, as `Typeface.create(typeface(bytes), weight, italic)` draws it, with
     * the family of the files [lastFont] before the system's. It does not use the cache of that call, see
     * [com.bakenative.BakeStyledFonts].
     * [plain] keeps Android from making the [lastFont] bold or slanted. The system's fonts it does not reach.
     */
    @JvmStatic
    fun drawnAs(
        bytes: ByteBuffer, lastFont: List<BakeFontFile>, plain: UnsynthesizedStyle?,
    ): (Int, Boolean) -> Typeface = Styles(builder(Font.Builder(bytes).build(), lastFont, plain))

    /** A class of its own, not a lambda: R8 may merge a lambda with one of a class that Android 9 loads. */
    private class Styles(private val builder: Typeface.CustomFallbackBuilder) : (Int, Boolean) -> Typeface {
        override fun invoke(weight: Int, italic: Boolean): Typeface = builder.setStyle(FontStyle(weight, slant(italic))).build()
    }

    /**
     * The one face of [rule], whose file has [weight], with [lastFont] behind it. Android makes a font bold or slanted
     * when it is lighter or more upright than the typeface, so the one that has to stay says that it is not.
     * Throws when the file of [rule] cannot be read.
     */
    @JvmStatic
    fun typeface(
        rule: BakeFontFaceRule, weight: Int, variation: String?, lastFont: BakeLastFont?, fakeBold: Boolean, fakeItalic: Boolean,
    ): Typeface {
        val lastBold = lastFont?.fakeBold == true
        val lastItalic = lastFont?.fakeItalic == true
        val style = FontStyle(if (fakeBold || lastBold) FAKE_BOLD else 400, slant(fakeItalic || lastItalic))
        val bytes = if (rule.file != null) BakeFontBytes.of(rule.file)
        else BakeFontBytes.of(rule.assets!!, rule.assetPackage, rule.assetPath!!)
        val font = Font.Builder(bytes)
        if (variation != null) font.setFontVariationSettings(variation)
        font.setWeight(if (lastBold && !fakeBold) FAKE_BOLD else weight)
        font.setSlant(slant(rule.italic || (lastItalic && !fakeItalic)))
        val builder = Typeface.CustomFallbackBuilder(FontFamily.Builder(font.build()).build())
        if (lastFont != null) runCatching { behind(lastFont, style) }.getOrNull()?.let { builder.addCustomFallback(it) }
        return builder.setStyle(style).build()
    }

    private fun behind(lastFont: BakeLastFont, style: FontStyle): FontFamily {
        val font = Font.Builder(lastFont.file.bytes())
        font.setWeight(if (lastFont.fakeBold) 400 else style.weight)
        font.setSlant(if (lastFont.fakeItalic) FontStyle.FONT_SLANT_UPRIGHT else style.slant)
        return FontFamily.Builder(font.build()).build()
    }

    private fun slant(italic: Boolean) = if (italic) FontStyle.FONT_SLANT_ITALIC else FontStyle.FONT_SLANT_UPRIGHT

    private fun builder(
        font: Font, lastFont: List<BakeFontFile>, plain: UnsynthesizedStyle?,
    ): Typeface.CustomFallbackBuilder {
        val builder = Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build())
        val last = if (plain == null) family(lastFont) else family(lastFont, plain)
        if (last != null) builder.addCustomFallback(last)
        return builder
    }

    /** One family from the [files] that can be read, the first file of each style. */
    private fun family(files: List<BakeFontFile>): FontFamily? {
        var family: FontFamily.Builder? = null
        for ((_, font) in styles(files)) family = family?.addFont(font) ?: FontFamily.Builder(font)
        return family?.build()
    }

    /** The one of [files] that CSS picks for the style, which then needs nothing added. */
    private fun family(files: List<BakeFontFile>, plain: UnsynthesizedStyle): FontFamily? {
        val styles = styles(files)
        if (styles.isEmpty()) return null
        val picked = BakeFontMatch.match(
            styles, plain.weight, plain.italic,
            { it.second.style.weight }, { it.second.style.weight }, { it.second.style.slant == FontStyle.FONT_SLANT_ITALIC },
        )
        val font = Font.Builder(styles[picked].first.bytes())
        if (plain.keepsWeight) font.setWeight(plain.askedWeight)
        if (plain.keepsSlant) {
            font.setSlant(slant(plain.askedItalic))
        }
        return FontFamily.Builder(font.build()).build()
    }

    /** The [files] that can be read, the first one of each style. */
    private fun styles(files: List<BakeFontFile>): List<Pair<BakeFontFile, Font>> {
        val seenStyles = HashSet<Long>()
        return files.mapNotNull { file ->
            val font = runCatching { Font.Builder(file.bytes()).build() }.getOrNull() ?: return@mapNotNull null
            val style = font.style
            if (seenStyles.add((style.weight.toLong() shl 8) or style.slant.toLong())) file to font else null
        }
    }
}
