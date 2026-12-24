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
    private var defaultFaces: List<DefaultFace> = emptyList()

    /** One file of the default family, and what the file says it is. */
    private class DefaultFace(val file: BakeFontFile, val typeface: Typeface) {
        val weight = when {
            Build.VERSION.SDK_INT >= 28 -> typeface.weight
            typeface.isBold -> 700
            else -> 400
        }
        val italic = typeface.isItalic

        /** With the fallback fonts, which only Android 10 can attach. */
        val base: Typeface by lazy {
            if (Build.VERSION.SDK_INT < 29) typeface
            else runCatching { Fonts29.typeface(file.bytes(), fallbackFiles()) }.getOrDefault(typeface)
        }
    }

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
        familyLower == defaultFamilyLower && (defaultFaces.isNotEmpty() || familyLower == SYSTEM_FAMILY)

    private fun reportMissingDefault() {
        val family = defaultFamily
        if (family == null || !reportsMissingDefault || defaultFamilyLower == SYSTEM_FAMILY) return
        if (!reportedMissing.add(family)) return
        Log.w(BakeNativeRootView.TAG, "setDefaultFontFamily: no font is registered for \"$family\", so text uses the system font")
    }

    /** What a registration made from [font]. */
    private fun madeTypeface(font: BakeFontFile): Typeface? = when (font) {
        is BakeFontFile.InFolder -> fileTypefaces[font.path, ""]
        is BakeFontFile.InAssets -> font.typeface()
    }

    private fun rebuildBaseLocked() {
        BakeTextLines.fontsChanged()
        cache.clear()
        // An app may have deleted an old update.
        for (files in registeredFiles.values) files.removeAll { !it.exists }
        defaultFaces = defaultFamily?.let { registeredFiles[it] }.orEmpty().mapNotNull { file ->
            madeTypeface(file)?.let { DefaultFace(file, it) }
        }
    }

    /** The files of every registered family but the default one: the faces a missing glyph falls back to. */
    @Synchronized
    fun fallbackFiles(): List<List<BakeFontFile>> =
        registeredFiles.filter { (family, files) -> family != defaultFamily && files.isNotEmpty() }.values.map { it.toList() }

    /** The characters of the file that draws this style, or of the system's font. */
    @Synchronized
    fun glyphs(weight: Int, italic: Boolean): BakeGlyphs =
        faceFor(weight, italic)?.file?.glyphs() ?: BakeSystemGlyphs(SYSTEM_FAMILY, get(weight, italic))

    private fun faceFor(weight: Int, italic: Boolean): DefaultFace? {
        val faces = defaultFaces
        if (faces.isEmpty()) return null
        return faces[BakeFontMatch.match(faces, weight, italic, { it.weight }, { it.weight }, { it.italic })]
    }

    @Synchronized
    fun get(
        weight: Int,
        italic: Boolean = false,
        fontSynthesis: Int = FONT_SYNTHESIS_ALL,
    ): Typeface {
        cache[BakeTextLayoutMath.typefaceKey(weight, italic, fontSynthesis)]?.let { return it }
        val face = faceFor(weight, italic)
        val resolved = BakeTextLayoutMath.resolveTypefaceStyle(weight, italic, fontSynthesis, face?.weight, face?.italic ?: false)
        if (face != null) {
            return cache.getOrPut(resolved.cacheKey) {
                if (Build.VERSION.SDK_INT >= 28) {
                    Typeface.create(face.base, resolved.effectiveWeight, resolved.effectiveItalic)
                } else {
                    face.base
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
