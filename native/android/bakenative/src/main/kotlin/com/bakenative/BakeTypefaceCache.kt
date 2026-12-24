package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.util.Log
import com.bakenative.newer.Fonts29
import java.io.File
import java.util.Locale

internal object BakeTypefaceCache {
    private const val SYSTEM_FAMILY = "sans-serif"
    private val cache = HashMap<Int, Typeface>()
    private val registeredFiles = LinkedHashMap<String, MutableList<BakeFontFile>>()
    private val fileTypefaces = BakeFontFileCache<Typeface>()
    private val bundledFamilyTypefaces = LinkedHashMap<String, Typeface>()
    private val puaGlyphCache = HashMap<Int, Typeface?>()
    private val glyphProbePaint = Paint()
    @Volatile
    private var defaultFamily: String? = null
    @Volatile
    private var defaultFamilyLower = SYSTEM_FAMILY
    @Volatile
    private var customBaseTypeface: Typeface? = null
    @Volatile
    private var customHasBoldFace: Boolean = false
    @Volatile
    private var customHasItalicFace: Boolean = false

    /** Set by a development build: name a default family that has no font, once. */
    @Volatile
    var reportsMissingDefault = false
    private val reportedMissing = HashSet<String>()

    /** Changes with [fallbackFiles]. */
    @Volatile
    var fallbackGeneration = 0
        private set

    @Synchronized
    fun registerFont(family: String, file: File) {
        if (!file.isFile) return
        val list = registeredFiles.getOrPut(family) { ArrayList() }
        val path = file.absolutePath
        val font = BakeFontFile.InFolder(path)
        val added = font !in list
        if (added) list.add(font)
        val changed = fileTypefaces.check(file)
        val tf = fileTypefaces[path, ""] ?: font.typeface()?.also { fileTypefaces[path, ""] = it }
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
        val font = BakeFontFile.InAssets(assets, assetPackage, assetPath)
        if (registeredFiles[family]?.contains(font) == true) return
        val tf = font.typeface() ?: return
        registeredFiles.getOrPut(family) { ArrayList() }.add(font)
        bundledFamilyTypefaces[family] = tf
        puaGlyphCache.clear()
        fallbackGeneration++
        rebuildBaseLocked()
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
        defaultFamilyLower = family?.lowercase(Locale.US) ?: SYSTEM_FAMILY
        fallbackGeneration++
        rebuildBaseLocked()
    }

    fun currentDefaultFamily(): String = defaultFamily ?: SYSTEM_FAMILY

    /** True when a text that names [familyLower] gets the default font. Without a font for it, CSS looks further. */
    fun isDefaultFont(familyLower: String): Boolean =
        familyLower == defaultFamilyLower && (customBaseTypeface != null || familyLower == SYSTEM_FAMILY)

    private fun reportMissingDefault() {
        val family = defaultFamily
        if (family == null || !reportsMissingDefault || defaultFamilyLower == SYSTEM_FAMILY) return
        if (!reportedMissing.add(family)) return
        Log.w(BakeNativeRootView.TAG, "setDefaultFontFamily: no font is registered for \"$family\", so text uses the system font")
    }

    private fun rebuildBaseLocked() {
        BakeTextLines.fontsChanged()
        cache.clear()
        customHasBoldFace = false
        customHasItalicFace = false
        // An app may have deleted an old update. One missing file would fail the whole family below.
        for (files in registeredFiles.values) files.removeAll { !it.exists }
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
        customBaseTypeface = primaryFiles.first().typeface()
    }

    /** The files of every registered family but the default one: the faces a missing glyph falls back to. */
    @Synchronized
    fun fallbackFiles(): List<List<BakeFontFile>> =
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
            reportMissingDefault()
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
