package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import android.os.Build
import androidx.annotation.RequiresApi
import java.io.File
import java.nio.ByteBuffer

internal object BakeTypefaceCache {
    private val cache = HashMap<Int, Typeface>()
    private val registeredFiles = LinkedHashMap<String, MutableList<File>>()
    private val fileTypefaces = BakeFontFileCache<Typeface>()
    private val registeredAssetPaths = HashSet<String>()
    private val bundledFamilyTypefaces = LinkedHashMap<String, Typeface>()
    private val puaGlyphCache = HashMap<Int, Typeface?>()
    private val glyphProbePaint = Paint()
    @Volatile
    private var defaultFamily: String? = null
    @Volatile
    private var customBaseTypeface: Typeface? = null
    @Volatile
    private var customHasBoldFace: Boolean = false
    @Volatile
    private var customHasItalicFace: Boolean = false

    /** Changes with the fonts that [addFallbackFamiliesTo] adds. */
    @Volatile
    var fallbackGeneration = 0
        private set

    @Synchronized
    fun registerFont(family: String, file: File) {
        if (!file.isFile) return
        val list = registeredFiles.getOrPut(family) { ArrayList() }
        val path = file.absolutePath
        val added = list.none { it.absolutePath == path }
        if (added) list.add(file)
        val changed = fileTypefaces.check(file)
        val tf = fileTypefaces[path, ""]
            ?: runCatching {
                if (Build.VERSION.SDK_INT >= 29) typefaceOf(BakeFontBytes.of(file)) else Typeface.createFromFile(file)
            }.getOrNull()?.also { fileTypefaces[path, ""] = it }
        if (tf != null && bundledFamilyTypefaces.put(family, tf) !== tf) puaGlyphCache.clear()
        // Every opening of a bundle comes here, and new fonts would add up.
        if (added || changed) {
            fallbackGeneration++
            rebuildBaseLocked()
        }
    }

    @Synchronized
    fun registerAssetFont(family: String, assets: AssetManager, assetPackage: String, assetPath: String) {
        if (assetPath.isEmpty()) return
        val dedupeKey = "$family|$assetPackage|$assetPath"
        if (!registeredAssetPaths.add(dedupeKey)) return
        val tf = runCatching {
            if (Build.VERSION.SDK_INT >= 29) {
                typefaceOf(BakeFontBytes.of(assets, assetPackage, assetPath))
            } else {
                Typeface.createFromAsset(assets, assetPath)
            }
        }.getOrNull() ?: return
        bundledFamilyTypefaces[family] = tf
        puaGlyphCache.clear()
        BakeTextLines.fontsChanged()
    }

    /** As `Typeface.createFromFile` makes it: the style of the file, with the system's fallback fonts. */
    @RequiresApi(29)
    private fun typefaceOf(bytes: ByteBuffer): Typeface {
        val font = Font.Builder(bytes).build()
        return Typeface.CustomFallbackBuilder(FontFamily.Builder(font).build()).setStyle(font.style).build()
    }

    @Synchronized
    fun getForText(
        text: String,
        weight: Int,
        italic: Boolean = false,
        fontSynthesis: Int = FONT_SYNTHESIS_ALL,
    ): Typeface {
        if (bundledFamilyTypefaces.isNotEmpty() && text.isNotEmpty()) {
            val puaCp = BakeTextLayoutMath.firstPrivateUseCodePoint(text)
            if (puaCp >= 0) {
                val resolved = if (puaGlyphCache.containsKey(puaCp)) {
                    puaGlyphCache[puaCp]
                } else {
                    val sample = String(Character.toChars(puaCp))
                    var match: Typeface? = null
                    for (tf in bundledFamilyTypefaces.values) {
                        glyphProbePaint.typeface = tf
                        if (glyphProbePaint.hasGlyph(sample)) {
                            match = tf
                            break
                        }
                    }
                    puaGlyphCache[puaCp] = match
                    match
                }
                if (resolved != null) {
                    return resolved
                }
            }
        }
        return get(weight, italic, fontSynthesis)
    }

    @Synchronized
    fun setDefaultFamily(family: String?) {
        if (family == defaultFamily) return
        defaultFamily = family
        fallbackGeneration++
        rebuildBaseLocked()
    }

    fun currentDefaultFamily(): String = defaultFamily ?: "sans-serif"

    private fun rebuildBaseLocked() {
        BakeTextLines.fontsChanged()
        cache.clear()
        customHasBoldFace = false
        customHasItalicFace = false
        val primaryName = defaultFamily
        val primaryFiles = primaryName?.let { registeredFiles[it] }
        if (primaryFiles.isNullOrEmpty()) {
            customBaseTypeface = null
            return
        }
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                fun buildFamily(files: List<File>, isPrimary: Boolean): FontFamily? {
                    var b: FontFamily.Builder? = null
                    val seenStyles = HashSet<Long>()
                    for (f in files) {
                        val font = Font.Builder(BakeFontBytes.of(f)).build()
                        val st = font.style
                        val styleKey = (st.weight.toLong() shl 8) or st.slant.toLong()
                        if (!seenStyles.add(styleKey)) continue
                        if (isPrimary) {
                            if (st.weight >= 600) customHasBoldFace = true
                            if (st.slant != FontStyle.FONT_SLANT_UPRIGHT) customHasItalicFace = true
                        }
                        b = if (b == null) FontFamily.Builder(font) else b.addFont(font)
                    }
                    return b?.build()
                }
                val primary = buildFamily(primaryFiles, isPrimary = true)
                if (primary != null) {
                    val tb = Typeface.CustomFallbackBuilder(primary)
                    for ((fam, files) in registeredFiles) {
                        if (fam == primaryName || files.isEmpty()) continue
                        buildFamily(files, isPrimary = false)?.let { tb.addCustomFallback(it) }
                    }
                    customBaseTypeface = tb.build()
                    return
                }
            } catch (_: Throwable) {
            }
        }
        customBaseTypeface = runCatching { Typeface.createFromFile(primaryFiles.first()) }.getOrNull()
    }

    @Synchronized
    fun addFallbackFamiliesTo(tb: Typeface.CustomFallbackBuilder) {
        if (Build.VERSION.SDK_INT < 29) return
        val primaryName = defaultFamily
        for ((fam, files) in registeredFiles) {
            if (fam == primaryName || files.isEmpty()) continue
            var b: FontFamily.Builder? = null
            val seenStyles = HashSet<Long>()
            for (f in files) {
                val font = runCatching { Font.Builder(BakeFontBytes.of(f)).build() }.getOrNull() ?: continue
                val st = font.style
                val styleKey = (st.weight.toLong() shl 8) or st.slant.toLong()
                if (!seenStyles.add(styleKey)) continue
                b = if (b == null) FontFamily.Builder(font) else b.addFont(font)
            }
            b?.build()?.let { tb.addCustomFallback(it) }
        }
    }

    @Synchronized
    fun get(
        weight: Int,
        italic: Boolean = false,
        fontSynthesis: Int = FONT_SYNTHESIS_ALL,
    ): Typeface {
        val custom = customBaseTypeface
        val resolved = BakeTextLayoutMath.resolveTypefaceStyle(
            weight = weight,
            italic = italic,
            fontSynthesis = fontSynthesis,
            hasCustomBase = custom != null,
            customHasBoldFace = customHasBoldFace,
            customHasItalicFace = customHasItalicFace,
        )
        if (custom != null) {
            return cache.getOrPut(resolved.cacheKey) {
                if ((resolved.effectiveWeight != 400 || resolved.effectiveItalic) && Build.VERSION.SDK_INT >= 28) {
                    Typeface.create(custom, resolved.effectiveWeight, resolved.effectiveItalic)
                } else {
                    custom
                }
            }
        }
        return cache.getOrPut(resolved.cacheKey) {
            if (Build.VERSION.SDK_INT >= 28) {
                Typeface.create(Typeface.DEFAULT, resolved.effectiveWeight, resolved.effectiveItalic)
            } else {
                val style = when {
                    resolved.effectiveWeight >= 600 && resolved.effectiveItalic -> Typeface.BOLD_ITALIC
                    resolved.effectiveWeight >= 600 -> Typeface.BOLD
                    resolved.effectiveItalic -> Typeface.ITALIC
                    else -> Typeface.NORMAL
                }
                Typeface.create(Typeface.DEFAULT, style)
            }
        }
    }
}
