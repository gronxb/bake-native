package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import com.bakenative.newer.Fonts29
import java.io.File

internal object BakeTypefaceCache {
    private val cache = HashMap<Int, Typeface>()
    private val registeredFiles = LinkedHashMap<String, MutableList<File>>()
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

    @Synchronized
    fun registerFont(family: String, file: File) {
        if (!file.isFile) return
        val list = registeredFiles.getOrPut(family) { ArrayList() }
        if (list.none { it.absolutePath == file.absolutePath }) {
            list.add(file)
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
        // An app may have deleted an old update. One missing file would fail the whole family below.
        for (files in registeredFiles.values) files.removeAll { !it.isFile }
        val primaryName = defaultFamily
        val primaryFiles = primaryName?.let { registeredFiles[it] }
        if (primaryFiles.isNullOrEmpty()) {
            customBaseTypeface = null
            return
        }
        if (Build.VERSION.SDK_INT >= 29) {
            val base = Fonts29.base(primaryFiles, fallbackFiles())
            customHasBoldFace = base.hasBold
            customHasItalicFace = base.hasItalic
            base.typeface?.let {
                customBaseTypeface = it
                return
            }
        }
        customBaseTypeface = runCatching { Typeface.createFromFile(primaryFiles.first()) }.getOrNull()
    }

    /** The files of every registered family but the default one: the faces a missing glyph falls back to. */
    @Synchronized
    fun fallbackFiles(): List<List<File>> =
        registeredFiles.filter { (family, files) -> family != defaultFamily && files.isNotEmpty() }.values.map { it.toList() }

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
