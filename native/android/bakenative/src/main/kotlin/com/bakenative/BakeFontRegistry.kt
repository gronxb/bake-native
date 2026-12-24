package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import android.text.style.TypefaceSpan
import com.bakenative.newer.Fonts29
import java.io.File
import java.util.Locale

internal const val FONT_SYNTHESIS_WEIGHT = 1
internal const val FONT_SYNTHESIS_STYLE = 2
internal const val FONT_SYNTHESIS_ALL = FONT_SYNTHESIS_WEIGHT or FONT_SYNTHESIS_STYLE

/**
 * Pure descriptor for a bundled `@font-face` rule parsed from `manifest.json`.
 */
internal data class BakeFontFaceRule(
    val family: String,
    val familyLower: String,
    val weightMin: Int,
    val weightMax: Int,
    val italic: Boolean,
    val unicodeRanges: List<IntRange>,
    val file: File?,
    val assetPath: String?,
    val assets: AssetManager?,
    val isVariable: Boolean,
    /** The APK of [assets]: two packages can have the same [assetPath]. */
    val assetPackage: String = "",
) {
    /** Names the font file. An asset cannot change while the app runs. */
    val sourceId: String? = file?.absolutePath ?: assetPath?.let { BakeFontBytes.assetSource(assetPackage, it) }

    /** The characters of the file, without [unicodeRanges]. */
    fun glyphs(): BakeGlyphs = when {
        file != null -> BakeFontCoverages.of(file)
        assets != null && assetPath != null -> BakeFontCoverages.of(assets, assetPackage, assetPath)
        else -> BakeGlyphs { true }
    }

    fun coversCodePoint(cp: Int): Boolean {
        if (unicodeRanges.isEmpty()) return true
        // By index: every character of a text comes here, and an iterator would be made for each.
        for (i in unicodeRanges.indices) if (cp in unicodeRanges[i]) return true
        return false
    }
}

internal data class BakeFontRun(
    val start: Int,
    val end: Int,
    val typeface: Typeface,
    /** False for the sign of a cut text, which takes no `letter-spacing`. */
    val spaced: Boolean = true,
)

internal data class BakeResolvedFont(
    val family: String,
    /** The first font of the list that can draw a space. It gives the line its height. */
    val primaryTypeface: Typeface,
    /** The font of each part, for the whole text. Null when all of it is in [primaryTypeface]. */
    val runs: List<BakeFontRun>? = null,
)

/**
 * Parses a CSS `font-weight` descriptor (`"400"`, `"700"`, `"100 900"`, `"bold"`, `"normal"`).
 */
internal fun parseCssWeightRange(raw: String?): Pair<Int, Int> {
    if (raw.isNullOrBlank()) return 400 to 400
    val tokens = raw.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (tokens.isEmpty()) return 400 to 400
    fun parseOne(tok: String): Int? = when (tok.lowercase(Locale.US)) {
        "normal" -> 400
        "bold" -> 700
        else -> tok.toFloatOrNull()?.toInt()?.coerceIn(1, 1000)
    }
    val first = parseOne(tokens[0]) ?: return 400 to 400
    val second = tokens.getOrNull(1)?.let(::parseOne) ?: first
    return minOf(first, second) to maxOf(first, second)
}

/**
 * Extracts `unicode-range` codepoint intervals from an `@font-face` CSS declaration string
 * (e.g. `unicode-range: U+0-7F, U+30-39, U+4??;`). Returns empty list when unrestricted.
 */
internal fun parseCssUnicodeRanges(css: String?): List<IntRange> {
    if (css.isNullOrBlank()) return emptyList()
    val match = Regex("unicode-range\\s*:\\s*([^;]+)", RegexOption.IGNORE_CASE).find(css)
        ?: return emptyList()
    val raw = match.groupValues[1]
    val out = ArrayList<IntRange>()
    for (part in raw.split(',')) {
        val tok = part.trim()
        if (tok.length < 3 || (tok[0] != 'U' && tok[0] != 'u') || tok[1] != '+') continue
        val body = tok.substring(2)
        val dash = body.indexOf('-')
        if (dash > 0) {
            val lo = body.substring(0, dash).toIntOrNull(16) ?: continue
            val hi = body.substring(dash + 1).toIntOrNull(16) ?: continue
            if (lo <= hi) out.add(lo..hi)
        } else if (body.contains('?')) {
            val lo = body.replace('?', '0').toIntOrNull(16) ?: continue
            val hi = body.replace('?', 'F').toIntOrNull(16) ?: continue
            if (lo <= hi) out.add(lo..hi)
        } else {
            val cp = body.toIntOrNull(16) ?: continue
            out.add(cp..cp)
        }
    }
    return out
}

/**
 * Splits a comma-delimited CSS `font-family` stack, stripping outer quotes and whitespace.
 */
internal fun parseCssFamilyList(csv: String?): List<String> {
    if (csv.isNullOrBlank()) return emptyList()
    val out = ArrayList<String>()
    for (part in csv.split(',')) {
        val cleaned = part.trim().trim('"', '\'').trim()
        if (cleaned.isNotEmpty()) out.add(cleaned)
    }
    return out
}

/**
 * CSS Fonts 4 `@font-face` registry for Android (`BakeViews` + `BakeTextMeasurer`).
 * The core puts the fonts of a style in order; this makes them and finds the font of each character ([BakeFontChain]).
 */
internal object BakeFontRegistry {
    private const val GENERIC = "generic"
    private const val MAX_STYLES = 256
    private val manifestRules = ArrayList<BakeFontFaceRule>()
    private val chains = ArrayList<StyleFonts>()
    /** The [BakeTextLines.fontGeneration] of [chains]. */
    private var chainGeneration = -1L
    /** Stays when another bundle opens, see [BakeFontFileCache]. */
    private val typefaces = BakeFontFileCache<Typeface>()
    private var fallbackGeneration = 0

    /** The fonts of one style, or null when it is drawn in the app's default font. */
    private class StyleFonts(
        val families: List<String>, val weight: Int, val italic: Boolean, val fontSynthesis: Int, val fonts: BakeFontChain?,
    ) {
        fun isFor(families: List<String>, weight: Int, italic: Boolean, fontSynthesis: Int): Boolean {
            if (weight != this.weight || italic != this.italic || fontSynthesis != this.fontSynthesis) return false
            if (families.size != this.families.size) return false
            for (i in families.indices) if (families[i] != this.families[i]) return false
            return true
        }
    }

    @Synchronized
    fun replaceManifestFontFaces(rules: List<BakeFontFaceRule>) {
        manifestRules.clear()
        manifestRules.addAll(rules)
        dropTypefacesWithOldFallbacks()
        typefaces.checkAll(rules.mapNotNull { it.file })
        BakeFontBytes.dropMissingFiles()
        BakeFontCoverages.dropMissingFiles()
        BakeTextLines.fontsChanged()
    }

    /** A typeface holds the fallback fonts it was made with. */
    private fun dropTypefacesWithOldFallbacks() {
        val generation = BakeTypefaceCache.fallbackGeneration
        if (generation != fallbackGeneration) typefaces.clear()
        fallbackGeneration = generation
    }

    /**
     * The fonts that draw [text] in a style. Returns `null` when it is drawn in the app's default font
     * ([BakeTypefaceCache]): also when no family of the list has a font.
     */
    @Synchronized
    fun resolve(
        families: List<String>,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
        text: String,
    ): BakeResolvedFont? = chainOf(families, weight, italic, fontSynthesis)?.resolve(text)

    /** The font that draws the [sign] of a cut text. Null: the app's default font. */
    @Synchronized
    fun signTypeface(families: List<String>, weight: Int, italic: Boolean, fontSynthesis: Int, sign: String): Typeface? =
        chainOf(families, weight, italic, fontSynthesis)?.signTypeface(sign[0].code)

    /** Whether the CSS "first available font" of the list has a glyph for "…". */
    @Synchronized
    fun hasEllipsis(families: List<String>, weight: Int, italic: Boolean, fontSynthesis: Int): Boolean {
        val glyphs = chainOf(families, weight, italic, fontSynthesis)?.firstAvailable?.glyphs
            ?: BakeTypefaceCache.glyphs(weight, italic)
        return glyphs.has(ELLIPSIS[0].code)
    }

    private fun chainOf(families: List<String>, weight: Int, italic: Boolean, fontSynthesis: Int): BakeFontChain? {
        if (families.isEmpty()) return null
        val used = weight.coerceIn(100, 900)
        val generation = BakeTextLines.fontGeneration
        if (generation != chainGeneration) {
            // A font was registered, or another one is the default.
            chains.clear()
            dropTypefacesWithOldFallbacks()
            chainGeneration = generation
        }
        for (i in chains.indices) {
            if (chains[i].isFor(families, used, italic, fontSynthesis)) return chains[i].fonts
        }
        // An animated weight makes a style for each step.
        if (chains.size == MAX_STYLES) chains.clear()
        val fonts = BakeFontChain.of(listedFonts(families, used, italic, fontSynthesis), used, italic, fontSynthesis)
        chains.add(StyleFonts(families.toList(), used, italic, fontSynthesis, fonts))
        return fonts
    }

    /** The fonts of the list in the core's order, without the families that this app has no font for. */
    private fun listedFonts(families: List<String>, weight: Int, italic: Boolean, fontSynthesis: Int): List<BakeListedFont> {
        val fonts = ArrayList<BakeListedFont>()
        val order = BakeFontMatch.chain(manifestRules, families, weight, italic)
        var at = 0
        while (at < order.size) {
            if (order[at] < 0) {
                platformFont(families[-1 - order[at]], weight, italic, fontSynthesis)?.let(fonts::add)
                at++
                continue
            }
            val family = manifestRules[order[at]].familyLower
            val start = at
            while (at < order.size && order[at] >= 0 && manifestRules[order[at]].familyLower == family) at++
            if (at - start == 1 && BakeTypefaceCache.isDefaultFont(family)) {
                fonts.add(defaultFont(family, weight, italic))
            } else {
                for (i in start until at) fonts.add(bundledFont(manifestRules[order[i]], weight, italic, fontSynthesis))
            }
        }
        return fonts
    }

    private fun bundledFont(rule: BakeFontFaceRule, weight: Int, italic: Boolean, fontSynthesis: Int): BakeListedFont {
        val file by lazy(LazyThreadSafetyMode.NONE) { rule.glyphs() }
        return BakeListedFont(
            rule.family, { rule.coversCodePoint(it) && file.has(it) },
            hasSpace = rule.coversCodePoint(0x20), isDefault = false,
        ) { instantiateRule(rule, weight, italic, fontSynthesis) }
    }

    private fun defaultFont(family: String, weight: Int, italic: Boolean): BakeListedFont {
        val glyphs by lazy(LazyThreadSafetyMode.NONE) { BakeTypefaceCache.glyphs(weight, italic) }
        return BakeListedFont(family, { glyphs.has(it) }, hasSpace = true, isDefault = true) { null }
    }

    /** A font that the app registered itself, or a generic family. */
    private fun platformFont(family: String, weight: Int, italic: Boolean, fontSynthesis: Int): BakeListedFont? {
        val lower = family.lowercase(Locale.US)
        if (BakeTypefaceCache.isDefaultFont(lower)) return defaultFont(lower, weight, italic)
        val generic = lower.removePrefix("ui-")
        val base = when (generic) {
            "monospace" -> Typeface.MONOSPACE
            "serif" -> Typeface.SERIF
            "sans-serif" -> Typeface.SANS_SERIF
            else -> return BakeTypefaceCache.registeredFont(lower, weight, italic, fontSynthesis)
        }
        val typeface = resolveGenericTypeface(lower, base, weight, italic)
        return BakeListedFont(lower, BakeSystemGlyphs(generic, typeface), hasSpace = true, isDefault = false) { typeface }
    }

    private fun resolveGenericTypeface(
        lower: String,
        base: Typeface,
        weight: Int,
        italic: Boolean,
    ): Typeface {
        val key = "$lower|$weight|$italic"
        typefaces[GENERIC, key]?.let { return it }
        val built = if (Build.VERSION.SDK_INT >= 28) {
            Typeface.create(base, weight, italic)
        } else {
            val style = when {
                weight >= 600 && italic -> Typeface.BOLD_ITALIC
                weight >= 600 -> Typeface.BOLD
                italic -> Typeface.ITALIC
                else -> Typeface.NORMAL
            }
            Typeface.create(base, style)
        }
        typefaces[GENERIC, key] = built
        return built
    }

    private fun instantiateRule(
        rule: BakeFontFaceRule,
        requestedWeight: Int,
        requestedItalic: Boolean,
        fontSynthesis: Int,
    ): Typeface? {
        val synthWeight = (fontSynthesis and FONT_SYNTHESIS_WEIGHT) != 0
        val synthStyle = (fontSynthesis and FONT_SYNTHESIS_STYLE) != 0
        val targetWeight = if (rule.isVariable) {
            requestedWeight.coerceIn(rule.weightMin, rule.weightMax)
        } else {
            rule.weightMin
        }
        val needFakeBold = !rule.isVariable && synthWeight && requestedWeight >= 600 && rule.weightMax < 600
        val needFakeItalic = synthStyle && requestedItalic && !rule.italic
        val source = rule.sourceId ?: return null
        val key = "v=${rule.isVariable}|i=${rule.italic}|w=$targetWeight|fb=$needFakeBold|fi=$needFakeItalic"
        typefaces[source, key]?.let { return it }

        val built = buildTypeface(rule, targetWeight, needFakeBold, needFakeItalic) ?: return null
        typefaces[source, key] = built
        return built
    }

    private fun buildTypeface(
        rule: BakeFontFaceRule,
        targetWeight: Int,
        fakeBold: Boolean,
        fakeItalic: Boolean,
    ): Typeface? {
        val variation = if (rule.isVariable) "'wght' $targetWeight" else null
        val base: Typeface? = if (Build.VERSION.SDK_INT >= 29) {
            if (rule.file == null && (rule.assets == null || rule.assetPath == null)) return null
            // With the fallback script faces (e.g. Hebrew/Arabic) that are registered.
            runCatching {
                Fonts29.typeface(rule, targetWeight.coerceIn(100, 900), variation, BakeTypefaceCache.fallbackFiles())
            }.getOrNull() ?: runCatching {
                when {
                    rule.file != null -> Typeface.createFromFile(rule.file)
                    rule.assets != null && rule.assetPath != null -> Typeface.createFromAsset(rule.assets, rule.assetPath)
                    else -> null
                }
            }.getOrNull()
        } else if (Build.VERSION.SDK_INT >= 26) {
            runCatching {
                val tb = when {
                    rule.file != null -> Typeface.Builder(rule.file)
                    rule.assets != null && rule.assetPath != null -> Typeface.Builder(rule.assets, rule.assetPath)
                    else -> return null
                }
                if (variation != null) {
                    tb.setFontVariationSettings(variation)
                }
                tb.build()
            }.getOrNull()
        } else {
            runCatching {
                when {
                    rule.file != null -> Typeface.createFromFile(rule.file)
                    rule.assets != null && rule.assetPath != null -> Typeface.createFromAsset(rule.assets, rule.assetPath)
                    else -> null
                }
            }.getOrNull()
        }

        if (base == null) return null
        if (!fakeBold && !fakeItalic) return base
        return if (Build.VERSION.SDK_INT >= 28) {
            Typeface.create(base, if (fakeBold) 700 else targetWeight.coerceIn(100, 900), fakeItalic)
        } else {
            val style = when {
                fakeBold && fakeItalic -> Typeface.BOLD_ITALIC
                fakeBold -> Typeface.BOLD
                else -> Typeface.ITALIC
            }
            Typeface.create(base, style)
        }
    }

    /** [text] with the font of each run, for `StaticLayout`, which breaks its lines. */
    fun toSpannable(text: String, runs: List<BakeFontRun>): CharSequence =
        SpannableString(text).also { addSpans(it, 0, runs) }

    /** Sets the font of each run on the part of [text] that starts at [offset]. */
    fun addSpans(text: SpannableString, offset: Int, runs: List<BakeFontRun>) {
        for (run in runs) {
            val s = (offset + run.start).coerceIn(0, text.length)
            val e = (offset + run.end).coerceIn(s, text.length)
            if (e <= s) continue
            val span: Any = if (Build.VERSION.SDK_INT >= 28) {
                TypefaceSpan(run.typeface)
            } else {
                CompatTypefaceSpan(run.typeface)
            }
            text.setSpan(span, s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            if (!run.spaced) text.setSpan(NoLetterSpacing(), s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }
}

private class CompatTypefaceSpan(private val tf: Typeface) : MetricAffectingSpan() {
    override fun updateDrawState(ds: TextPaint) {
        ds.typeface = tf
    }

    override fun updateMeasureState(paint: TextPaint) {
        paint.typeface = tf
    }
}
