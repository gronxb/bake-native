package com.bakenative.newer

import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import androidx.annotation.RequiresApi
import com.bakenative.BakeFontFaceRule
import java.io.File

/** Typefaces from font files, with the fallback families that only Android 10 can attach. */
@RequiresApi(29)
internal object Fonts29 {
    class Base {
        /** Null when a file could not be read. */
        var typeface: Typeface? = null
        var hasBold = false
        var hasItalic = false
    }

    /** The default family from all files of [primary]. */
    @JvmStatic
    fun base(primary: List<File>, fallbacks: List<List<File>>): Base {
        val base = Base()
        try {
            val family = family(primary, skipBroken = false, base) ?: return base
            val builder = Typeface.CustomFallbackBuilder(family)
            for (files in fallbacks) family(files, skipBroken = false, null)?.let { builder.addCustomFallback(it) }
            base.typeface = builder.build()
        } catch (_: Throwable) {
        }
        return base
    }

    /** The one face of [rule]. Throws when its file cannot be read. */
    @JvmStatic
    fun typeface(rule: BakeFontFaceRule, weight: Int, variation: String?, fallbacks: List<List<File>>): Typeface {
        val font = if (rule.file != null) Font.Builder(rule.file) else Font.Builder(rule.assets!!, rule.assetPath!!)
        if (variation != null) font.setFontVariationSettings(variation)
        font.setWeight(weight)
        font.setSlant(if (rule.italic) FontStyle.FONT_SLANT_ITALIC else FontStyle.FONT_SLANT_UPRIGHT)
        val builder = Typeface.CustomFallbackBuilder(FontFamily.Builder(font.build()).build())
        for (files in fallbacks) family(files, skipBroken = true, null)?.let { builder.addCustomFallback(it) }
        return builder.build()
    }

    /** One family from [files], the first file of each style. [base] learns which styles there are. */
    private fun family(files: List<File>, skipBroken: Boolean, base: Base?): FontFamily? {
        var family: FontFamily.Builder? = null
        val seenStyles = HashSet<Long>()
        for (file in files) {
            val font = try {
                Font.Builder(file).build()
            } catch (e: Throwable) {
                if (skipBroken) continue
                throw e
            }
            val style = font.style
            if (!seenStyles.add((style.weight.toLong() shl 8) or style.slant.toLong())) continue
            if (base != null) {
                if (style.weight >= 600) base.hasBold = true
                if (style.slant != FontStyle.FONT_SLANT_UPRIGHT) base.hasItalic = true
            }
            family = family?.addFont(font) ?: FontFamily.Builder(font)
        }
        return family?.build()
    }
}
