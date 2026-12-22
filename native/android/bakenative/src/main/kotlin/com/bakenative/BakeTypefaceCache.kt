package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import android.os.Build
import java.io.File

internal object BakeTypefaceCache {
    private val cache = HashMap<Int, Typeface>()
    private val registeredFiles = LinkedHashMap<String, MutableList<File>>()
    private val registeredAssetPaths = HashSet<String>()
    private val bundledFamilyTypefaces = LinkedHashMap<String, Typeface>()
    private val puaGlyphCache = HashMap<Int, Typeface?>()
    private val glyphProbePaint = Paint()
    // Android 9 only: a typeface cannot hold several of our files there.
    private val scriptFallback = BakeScriptFallback()
    @Volatile
    private var defaultFamily: String? = null
    @Volatile
    private var customBaseTypeface: Typeface? = null
    @Volatile
    private var customHasBoldFace: Boolean = false
    @Volatile
    private var customHasItalicFace: Boolean = false

    @Synchronized
    fun registerFont(family: String, file: File) {
        if (!file.isFile) return
        val list = registeredFiles.getOrPut(family) { ArrayList() }
        if (list.none { it.absolutePath == file.absolutePath }) {
            list.add(file)
            if (Build.VERSION.SDK_INT < 29) scriptFallback.register(file)
        }
        val tf = runCatching { Typeface.createFromFile(file) }.getOrNull()
        if (tf != null) {
            bundledFamilyTypefaces[family] = tf
            puaGlyphCache.clear()
        }
        rebuildBaseLocked()
    }

    @Synchronized
    fun registerAssetFont(family: String, assets: AssetManager, assetPath: String) {
        if (assetPath.isEmpty()) return
        val dedupeKey = "$family|$assetPath"
        if (!registeredAssetPaths.add(dedupeKey)) return
        val tf = runCatching { Typeface.createFromAsset(assets, assetPath) }.getOrNull() ?: return
        bundledFamilyTypefaces[family] = tf
        puaGlyphCache.clear()
        BakeTextLines.fontsChanged()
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
        defaultFamily = family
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
                        val font = Font.Builder(f).build()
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
        if (Build.VERSION.SDK_INT < 29) {
            customHasBoldFace = scriptFallback.hasBold(primaryFiles)
            customHasItalicFace = scriptFallback.hasItalic(primaryFiles)
        }
    }

    /**
     * Below Android 10: [runs] with the registered fonts of other families where the run's font lacks a
     * character. From Android 10 [addFallbackFamiliesTo] puts those fonts into the typeface.
     */
    @Synchronized
    fun splitForFallback(text: String, runs: List<BakeFontRun>, weight: Int, italic: Boolean): List<BakeFontRun> {
        val families = registeredFiles.filterKeys { it != defaultFamily }.values.filter { it.isNotEmpty() }
        return scriptFallback.split(text, runs, families, weight, italic)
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
                val font = runCatching { Font.Builder(f).build() }.getOrNull() ?: continue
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
                val files = if (Build.VERSION.SDK_INT < 29) defaultFamily?.let { registeredFiles[it] } else null
                val closest = files?.let { scriptFallback.typeface(it, resolved.effectiveWeight, resolved.effectiveItalic) }
                if (closest != null) {
                    closest
                } else if ((resolved.effectiveWeight != 400 || resolved.effectiveItalic) && Build.VERSION.SDK_INT >= 28) {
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
