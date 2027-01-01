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
    /** The font of each part, for all that was asked for. Null when all of it is in [primaryTypeface]. */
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
    private var defaultGeneration = 0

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
        // Each context has assets of its own for the same package.
        val otherRules = rules.map { it.copy(assets = null) } != manifestRules.map { it.copy(assets = null) }
        manifestRules.clear()
        manifestRules.addAll(rules)
        dropTypefacesWithAnOldDefaultFont()
        val otherFiles = typefaces.checkAll(rules.mapNotNull { it.file })
        BakeFontBytes.dropMissingFiles()
        BakeFontCoverages.dropMissingFiles()
        // The same bundle can open again, in a second view or after a restart. Then the open pages have the fonts already.
        if (otherRules || otherFiles) BakeTextLines.fontsChanged()
    }

    /** A typeface holds the default font it was made with. */
    private fun dropTypefacesWithAnOldDefaultFont() {
        val generation = BakeTypefaceCache.defaultGeneration
        if (generation != defaultGeneration) typefaces.clear()
        defaultGeneration = generation
    }

    /**
     * The fonts that draw [text], or its part from [from] to [to], in a style. Returns `null` when it is drawn in the app's default font
     * ([BakeTypefaceCache]): also when no family of the list has a font.
     */
    @Synchronized
    fun resolve(
        families: List<String>,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
        text: CharSequence,
        from: Int = 0,
        to: Int = text.length,
    ): BakeResolvedFont? = chainOf(families, weight, italic, fontSynthesis)?.resolve(text, from, to)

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
            dropTypefacesWithAnOldDefaultFont()
            chainGeneration = generation
        }
        for (i in chains.indices) {
            if (chains[i].isFor(families, used, italic, fontSynthesis)) return chains[i].fonts
        }
        // An animated weight makes a style for each step.
        if (chains.size == MAX_STYLES) chains.clear()
        val listed = listedFonts(families, used, italic, fontSynthesis)
        val fonts = BakeFontChain.of(withDefaultFont(listed, used, italic), listed.size, used, italic, fontSynthesis)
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
                val font = platformFont(families[-1 - order[at]], weight, italic, fontSynthesis)
                // `system-ui, sans-serif` is one font, and a text in one font is not looked at.
                if (font != null && fonts.none { it.family == font.family }) fonts.add(font)
                at++
                continue
            }
            val family = manifestRules[order[at]].familyLower
            val start = at
            while (at < order.size && order[at] >= 0 && manifestRules[order[at]].familyLower == family) at++
            if (at - start == 1 && BakeTypefaceCache.isDefaultFont(family)) {
                fonts.add(defaultFont(weight, italic))
            } else {
                for (i in start until at) fonts.add(bundledFont(manifestRules[order[i]], weight, italic, fontSynthesis))
            }
        }
        return fonts
    }

    /**
     * The app's default font after the named ones. From Android 10 a font of the app has it attached, so a text in one
     * named font is not looked at character by character. Nothing can be attached to a font of the system, and a font with
     * a `unicode-range` would draw a character out of it before Android asks the attached one.
     */
    private fun withDefaultFont(fonts: List<BakeListedFont>, weight: Int, italic: Boolean): List<BakeListedFont> {
        if (fonts.isEmpty() || fonts.any { it.isDefault }) return fonts
        if (fonts.none { it.hasRange }) {
            if (!BakeTypefaceCache.hasDefaultFont) return fonts
            if (Build.VERSION.SDK_INT >= 29 && fonts.none { it.glyphs is BakeSystemGlyphs }) return fonts
        }
        return fonts + defaultFont(weight, italic)
    }

    private fun bundledFont(rule: BakeFontFaceRule, weight: Int, italic: Boolean, fontSynthesis: Int): BakeListedFont {
        val file by lazy(LazyThreadSafetyMode.NONE) { rule.glyphs() }
        return BakeListedFont(
            rule.family, { rule.coversCodePoint(it) && file.has(it) },
            hasSpace = rule.coversCodePoint(0x20), isDefault = false, hasRange = rule.unicodeRanges.isNotEmpty(),
        ) { instantiateRule(rule, weight, italic, fontSynthesis) }
    }

    /** Its name is the one the app set, as for a text that needs no other font. */
    private fun defaultFont(weight: Int, italic: Boolean): BakeListedFont {
        val glyphs by lazy(LazyThreadSafetyMode.NONE) { BakeTypefaceCache.glyphs(weight, italic) }
        return BakeListedFont(BakeTypefaceCache.currentDefaultFamily(), { glyphs.has(it) }, hasSpace = true, isDefault = true) { null }
    }

    /** A font that the app registered itself, or a generic family. */
    private fun platformFont(family: String, weight: Int, italic: Boolean, fontSynthesis: Int): BakeListedFont? {
        val lower = family.lowercase(Locale.US).let { if (it == "system-ui") "sans-serif" else it }
        if (BakeTypefaceCache.isDefaultFont(lower)) return defaultFont(weight, italic)
        val generic = lower.removePrefix("ui-")
        val base = when (generic) {
            "monospace" -> Typeface.MONOSPACE
            "serif" -> Typeface.SERIF
            "sans-serif" -> Typeface.SANS_SERIF
            else -> return BakeTypefaceCache.registeredFont(family, weight, italic, fontSynthesis)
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
        // Draws what this font lacks. Android 9 cannot attach it, so there it is a font of the list.
        val last = if (Build.VERSION.SDK_INT < 29) null else BakeTypefaceCache.lastFont(requestedWeight, requestedItalic, fontSynthesis)
        // The system's fonts, which draw the rest, take it too. In steps of 100, so an animated weight makes few typefaces.
        val textWeight = if (synthWeight) requestedWeight.coerceIn(100, 900) / 100 * 100 else 400
        val textItalic = synthStyle && requestedItalic
        val key = "v=${rule.isVariable}|i=${rule.italic}|w=$targetWeight|fb=$needFakeBold|fi=$needFakeItalic|" +
            "t=$textWeight|$textItalic|${last?.key}"
        typefaces[source, key]?.let { return it }

        val built = buildTypeface(rule, source, targetWeight, needFakeBold, needFakeItalic, textWeight, textItalic, last) ?: return null
        typefaces[source, key] = built
        return built
    }

    private fun buildTypeface(
        rule: BakeFontFaceRule,
        source: String,
        targetWeight: Int,
        fakeBold: Boolean,
        fakeItalic: Boolean,
        textWeight: Int,
        textItalic: Boolean,
        last: BakeLastFont?,
    ): Typeface? {
        val variation = if (rule.isVariable) "'wght' $targetWeight" else null
        val fileWeight = targetWeight.coerceIn(100, 900)
        val direct = if (Build.VERSION.SDK_INT < 29) null else { _: Int, _: Boolean ->
            // Android adds the bold from a difference of 200 on.
            val drawnWeight = if (fakeBold) maxOf(textWeight, fileWeight + 200) else textWeight
            Fonts29.typeface(
                rule, if (fakeBold) fileWeight else drawnWeight, textItalic && !fakeItalic, variation, last, drawnWeight, textItalic,
            )
        }
        if (fakeBold || fakeItalic) {
            val base = BakeStyledFonts.Base(source, typefaces.stamp(source), variation)
            return BakeStyledFonts.of(base, if (fakeBold) 700 else fileWeight, fakeItalic, direct) { typefaceBelow29(rule, variation) }
        }
        return direct?.let { runCatching { it(400, false) }.getOrNull() } ?:
            typefaceBelow29(rule, variation, if (rule.isVariable) textWeight else null)
    }

    /** The font as Android 9 reads it, or as one of [weight], which the system's fonts then take too. Null when it cannot be read. */
    private fun typefaceBelow29(rule: BakeFontFaceRule, variation: String?, weight: Int? = null): Typeface? = runCatching {
        val builder = when {
            rule.file != null -> Typeface.Builder(rule.file)
            rule.assets != null && rule.assetPath != null -> Typeface.Builder(rule.assets, rule.assetPath)
            else -> return null
        }
        if (variation != null) builder.setFontVariationSettings(variation)
        if (weight != null) builder.setWeight(weight)
        builder.build()
    }.getOrNull()

    /** [text] with the font of each run, for `StaticLayout`, which breaks its lines. */
    fun toSpannable(text: String, runs: List<BakeFontRun>): CharSequence =
        SpannableString(text).also { addSpans(it, runs) }

    private fun addSpans(text: SpannableString, runs: List<BakeFontRun>) {
        for (run in runs) {
            val s = run.start.coerceIn(0, text.length)
            val e = run.end.coerceIn(s, text.length)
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
