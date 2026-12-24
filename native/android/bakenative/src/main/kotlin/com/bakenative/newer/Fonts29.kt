package com.bakenative.newer

import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import androidx.annotation.RequiresApi
import com.bakenative.BakeFontBytes
import com.bakenative.BakeFontFaceRule
import com.bakenative.BakeFontFile
import java.nio.ByteBuffer

/** Typefaces from the shared bytes of font files, with the fallback families that only Android 10 can attach. */
@RequiresApi(29)
internal object Fonts29 {
    /** As `Typeface.createFromFile` makes it: the style of the file, with [fallbacks] and the system's fallback fonts. */
    @JvmStatic
    fun typeface(bytes: ByteBuffer, fallbacks: List<List<BakeFontFile>> = emptyList()): Typeface {
        val font = Font.Builder(bytes).build()
        return builder(font, fallbacks).setStyle(font.style).build()
    }

    /**
     * The font in any weight and slant, as `Typeface.create(typeface(bytes, fallbacks), weight, italic)` draws it.
     * It does not use the cache of that call, see [com.bakenative.BakeStyledFonts].
     */
    @JvmStatic
    fun styles(bytes: ByteBuffer, fallbacks: List<List<BakeFontFile>>): (Int, Boolean) -> Typeface {
        val builder = builder(Font.Builder(bytes).build(), fallbacks)
        return { weight, italic -> builder.setStyle(FontStyle(weight, slant(italic))).build() }
    }

    /**
     * The one face of [rule], whose file has [weight], drawn as a text of [textWeight] and [textItalic].
     * Throws when its file cannot be read.
     */
    @JvmStatic
    fun typeface(
        rule: BakeFontFaceRule, weight: Int, variation: String?, fallbacks: List<List<BakeFontFile>>,
        textWeight: Int, textItalic: Boolean,
    ): Typeface {
        val bytes = if (rule.file != null) BakeFontBytes.of(rule.file)
        else BakeFontBytes.of(rule.assets!!, rule.assetPackage, rule.assetPath!!)
        val font = Font.Builder(bytes)
        if (variation != null) font.setFontVariationSettings(variation)
        font.setWeight(weight)
        font.setSlant(slant(rule.italic))
        return builder(font.build(), fallbacks).setStyle(FontStyle(textWeight, slant(textItalic))).build()
    }

    private fun slant(italic: Boolean) = if (italic) FontStyle.FONT_SLANT_ITALIC else FontStyle.FONT_SLANT_UPRIGHT

    private fun builder(font: Font, fallbacks: List<List<BakeFontFile>>): Typeface.CustomFallbackBuilder {
        val builder = Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build())
        for (files in fallbacks) family(files)?.let { builder.addCustomFallback(it) }
        return builder
    }

    /** One family from the [files] that can be read, the first file of each style. */
    private fun family(files: List<BakeFontFile>): FontFamily? {
        var family: FontFamily.Builder? = null
        val seenStyles = HashSet<Long>()
        for (file in files) {
            val font = try {
                Font.Builder(file.bytes()).build()
            } catch (_: Throwable) {
                continue
            }
            val style = font.style
            if (!seenStyles.add((style.weight.toLong() shl 8) or style.slant.toLong())) continue
            family = family?.addFont(font) ?: FontFamily.Builder(font)
        }
        return family?.build()
    }
}
