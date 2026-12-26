package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.util.Log
import com.bakenative.newer.Fonts29
import java.io.File
import java.util.Locale

/**
 * The style of a text whose `font-synthesis` forbids a synthetic bold, a synthetic slant or both.
 *
 * Android makes a fallback font bold or slanted by itself when the file is lighter or more upright than the style
 * it is asked for ([askedWeight], [askedItalic]), and no flag turns that off. So the file says that it is that style.
 */
internal class UnsynthesizedStyle(
    val weight: Int,
    val italic: Boolean,
    val askedWeight: Int,
    val askedItalic: Boolean,
    val keepsWeight: Boolean,
    val keepsSlant: Boolean,
)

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
    private var defaultFaces: List<RegisteredFace> = emptyList()

    /** The names the app gave to `registerFont`, in lower case, without the fonts that a bundle brought. */
    private val appFiles = HashMap<String, LinkedHashSet<BakeFontFile>>()
    private val appFaces = HashMap<String, List<RegisteredFace>>()

    /** One registered file, and what the file says it is. */
    private class RegisteredFace(val file: BakeFontFile, private val typeface: Typeface, private val stamp: Any?) {
        val weight = typeface.weight
        val italic = typeface.isItalic

        /** With the fallback fonts, which only Android 10 can attach. Read once: the app may delete the files. */
        private val styles by lazy(LazyThreadSafetyMode.NONE) { withFallbacks(null) }

        private fun withFallbacks(plain: UnsynthesizedStyle?): ((Int, Boolean) -> Typeface)? =
            if (Build.VERSION.SDK_INT < 29) null
            else runCatching { Fonts29.drawnAs(file.bytes(), fallbackFiles(), plain) }.getOrNull()

        /** [plain] is the style of a text that forbids a synthetic bold or slant. */
        fun styled(weight: Int, italic: Boolean, plain: UnsynthesizedStyle?): Typeface {
            val direct = if (plain == null) styles else withFallbacks(plain)
            if (direct == null && weight == this.weight && italic == this.italic) return typeface
            return BakeStyledFonts.of(BakeStyledFonts.Base(file.source, stamp), weight, italic, direct) { typeface } ?: typeface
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

    /** [byApp]: every text can name it. A bundle's font is found by the `@font-face` rules of that bundle only. */
    @Synchronized
    fun registerFont(family: String, file: File, byApp: Boolean = true) {
        if (!file.isFile) return
        val list = registeredFiles.getOrPut(family) { ArrayList() }
        val path = file.absolutePath
        val font = BakeFontFile.InFolder(path)
        val added = font !in list
        if (added) list.add(font)
        val named = byApp && appFiles.getOrPut(family.lowercase(Locale.US)) { LinkedHashSet() }.add(font)
        val changed = fileTypefaces.check(file)
        val tf = fileTypefaces[path, ""] ?: font.typeface()?.also { fileTypefaces[path, ""] = it }
        if (tf != null && bundledFamilyTypefaces.put(family, tf) !== tf) puaGlyphCache.clear()
        // Every opening of a bundle comes here, and new fonts would add up.
        if (added || changed) fallbackGeneration++
        if (added || changed || named) rebuildBaseLocked()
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
        for (files in appFiles.values) files.removeAll { !it.exists }
        defaultFaces = facesOf(defaultFamily?.let { registeredFiles[it] }.orEmpty())
        appFaces.clear()
    }

    private fun facesOf(files: Collection<BakeFontFile>): List<RegisteredFace> =
        files.mapNotNull { file -> madeTypeface(file)?.let { RegisteredFace(file, it, fileTypefaces.stamp(file.source)) } }

    /** The font of a family that the app registered. Null when there is none with this name. */
    @Synchronized
    fun registeredFont(family: String, weight: Int, italic: Boolean, fontSynthesis: Int): BakeListedFont? {
        val familyLower = family.lowercase(Locale.US)
        val files = appFiles[familyLower] ?: return null
        val face = closest(appFaces.getOrPut(familyLower) { facesOf(files) }, weight, italic) ?: return null
        val glyphs by lazy(LazyThreadSafetyMode.NONE) { face.file.glyphs() }
        return BakeListedFont(family, { glyphs.has(it) }, hasSpace = true, isDefault = false) {
            styled(face, weight, italic, fontSynthesis)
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

    private fun faceFor(weight: Int, italic: Boolean): RegisteredFace? = closest(defaultFaces, weight, italic)

    private fun closest(faces: List<RegisteredFace>, weight: Int, italic: Boolean): RegisteredFace? {
        if (faces.isEmpty()) return null
        return faces[BakeFontMatch.match(faces, weight, italic, { it.weight }, { it.weight }, { it.italic })]
    }

    @Synchronized
    private fun styled(face: RegisteredFace, weight: Int, italic: Boolean, fontSynthesis: Int): Typeface {
        val style = BakeTextLayoutMath.resolveTypefaceStyle(weight, italic, fontSynthesis, face.weight, face.italic)
        val plain = unsynthesized(weight, italic, fontSynthesis, style)
        return face.styled(style.effectiveWeight, style.effectiveItalic, plain)
    }

    /** Null when Android has no reason to make a fallback font bold or slanted, or `font-synthesis` allows it. */
    private fun unsynthesized(
        weight: Int, italic: Boolean, fontSynthesis: Int, asked: BakeResolvedTypefaceStyle,
    ): UnsynthesizedStyle? {
        val keepsWeight = weight >= 600 && (fontSynthesis and FONT_SYNTHESIS_WEIGHT) == 0
        val keepsSlant = italic && (fontSynthesis and FONT_SYNTHESIS_STYLE) == 0
        if (!keepsWeight && !keepsSlant) return null
        return UnsynthesizedStyle(
            weight.coerceIn(100, 900), italic, asked.effectiveWeight, asked.effectiveItalic, keepsWeight, keepsSlant,
        )
    }

    @Synchronized
    fun get(
        weight: Int,
        italic: Boolean = false,
        fontSynthesis: Int = FONT_SYNTHESIS_ALL,
    ): Typeface {
        val key = BakeTextLayoutMath.typefaceKey(weight, italic, fontSynthesis)
        cache[key]?.let { return it }
        faceFor(weight, italic)?.let { face -> return cache.getOrPut(key) { styled(face, weight, italic, fontSynthesis) } }
        val resolved = BakeTextLayoutMath.resolveTypefaceStyle(weight, italic, fontSynthesis, null, false)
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
