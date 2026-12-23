package com.bakenative

import android.content.res.AssetManager
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.MetricAffectingSpan
import android.text.style.TypefaceSpan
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

    fun coversCodePoint(cp: Int): Boolean {
        if (unicodeRanges.isEmpty()) return true
        for (r in unicodeRanges) {
            if (cp in r) return true
        }
        return false
    }
}

internal data class BakeFontRun(
    val start: Int,
    val end: Int,
    val typeface: Typeface,
)

internal data class BakeResolvedFont(
    val family: String,
    val primaryTypeface: Typeface,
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
 * CSS Fonts 4 §5.2 font-weight matching against a non-empty list of candidate faces of one family.
 * When multiple rules match equally (e.g. identical range), the later declaration wins.
 */
internal fun matchCssFontWeight(candidates: List<BakeFontFaceRule>, targetWeight: Int): BakeFontFaceRule? {
    if (candidates.isEmpty()) return null
    val w = targetWeight.coerceIn(1, 1000)

    // 1. Direct range hit (last declared wins).
    for (i in candidates.size - 1 downTo 0) {
        val c = candidates[i]
        if (w in c.weightMin..c.weightMax) return c
    }

    fun closestAbove(from: Int, maxBound: Int): BakeFontFaceRule? {
        var best: BakeFontFaceRule? = null
        var bestDist = Int.MAX_VALUE
        for (c in candidates) {
            val dist = c.weightMin - from
            if (c.weightMin >= from && c.weightMin <= maxBound && dist <= bestDist) {
                bestDist = dist
                best = c
            }
        }
        return best
    }

    fun closestBelow(from: Int): BakeFontFaceRule? {
        var best: BakeFontFaceRule? = null
        var bestDist = Int.MAX_VALUE
        for (c in candidates) {
            val dist = from - c.weightMax
            if (c.weightMax <= from && dist <= bestDist) {
                bestDist = dist
                best = c
            }
        }
        return best
    }

    return when {
        w in 400..500 -> {
            closestAbove(w, 500) ?: closestBelow(w) ?: closestAbove(500, 1000)
        }
        w < 400 -> {
            closestBelow(w) ?: closestAbove(w, 1000)
        }
        else -> {
            closestAbove(w, 1000) ?: closestBelow(w)
        }
    }
}

/**
 * CSS Fonts 4 `@font-face` registry for Android (`BakeViews` + `BakeTextMeasurer`).
 * Handles static multi-weight families, variable `wght` axis instances, `unicode-range`
 * segmentation, family fallback stacks, and `font-synthesis: none`.
 */
internal object BakeFontRegistry {
    private const val GENERIC = "generic"
    private val manifestRules = ArrayList<BakeFontFaceRule>()
    private val rulesByFamily = HashMap<String, MutableList<BakeFontFaceRule>>()
    /** Stays when another bundle opens, see [BakeFontFileCache]. */
    private val typefaces = BakeFontFileCache<Typeface>()
    private var fallbackGeneration = 0

    @Synchronized
    fun replaceManifestFontFaces(rules: List<BakeFontFaceRule>) {
        manifestRules.clear()
        rulesByFamily.clear()
        // A typeface holds the fallback fonts it was made with.
        val generation = BakeTypefaceCache.fallbackGeneration
        if (generation != fallbackGeneration) typefaces.clear()
        fallbackGeneration = generation
        typefaces.checkAll(rules.mapNotNull { it.file })
        BakeFontBytes.dropMissingFiles()
        BakeTextLines.fontsChanged()
        for (r in rules) {
            manifestRules.add(r)
            rulesByFamily.getOrPut(r.familyLower) { ArrayList() }.add(r)
        }
    }

    /**
     * Resolves a CSS `font-family` stack against registered `@font-face` rules.
     * Returns `null` when no custom rule in the stack matches (letting callers fall back to
     * [BakeTypefaceCache]).
     */
    @Synchronized
    fun resolve(
        families: List<String>,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
        text: String,
    ): BakeResolvedFont? {
        if (families.isEmpty()) return null
        val defaultLower = BakeTypefaceCache.currentDefaultFamily().lowercase(Locale.US)
        val clampedW = weight.coerceIn(100, 900)

        for (fam in families) {
            val lower = fam.lowercase(Locale.US)
            // Let the default parity family use BakeTypefaceCache so process-registered
            // script fallbacks (Hebrew/Arabic) stay attached in CustomFallbackBuilder.
            if (lower == defaultLower) return null
            val allForFamily = rulesByFamily[lower]
            if (allForFamily != null && allForFamily.isNotEmpty()) {
                val styleFiltered = selectStyleCandidates(allForFamily, italic)
                val hasScopedRanges = styleFiltered.size > 1 && styleFiltered.any { it.unicodeRanges.isNotEmpty() }

                if (hasScopedRanges && text.isNotEmpty()) {
                    val runs = buildUnicodeRangeRuns(styleFiltered, clampedW, italic, fontSynthesis, text)
                    if (runs != null && runs.isNotEmpty()) {
                        val distinct = runs.size > 1
                        return BakeResolvedFont(
                            family = allForFamily.first().family,
                            primaryTypeface = runs.first().typeface,
                            runs = if (distinct) runs else null,
                        )
                    }
                }

                val chosen = matchCssFontWeight(styleFiltered, clampedW)
                if (chosen != null) {
                    val tf = instantiateRule(chosen, clampedW, italic, fontSynthesis)
                    if (tf != null) {
                        return BakeResolvedFont(family = chosen.family, primaryTypeface = tf, runs = null)
                    }
                }
                continue
            }
            val genericBase = when (lower) {
                "monospace", "ui-monospace" -> Typeface.MONOSPACE
                "serif", "ui-serif" -> Typeface.SERIF
                "sans-serif", "ui-sans-serif" -> Typeface.SANS_SERIF
                else -> null
            }
            if (genericBase != null) {
                val tf = resolveGenericTypeface(lower, genericBase, clampedW, italic)
                return BakeResolvedFont(family = lower, primaryTypeface = tf, runs = null)
            }
        }
        return null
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

    private fun selectStyleCandidates(
        rules: List<BakeFontFaceRule>,
        italic: Boolean,
    ): List<BakeFontFaceRule> {
        val exact = rules.filter { it.italic == italic }
        return if (exact.isNotEmpty()) exact else rules
    }

    private fun buildUnicodeRangeRuns(
        candidates: List<BakeFontFaceRule>,
        weight: Int,
        italic: Boolean,
        fontSynthesis: Int,
        text: String,
    ): List<BakeFontRun>? {
        val runs = ArrayList<BakeFontRun>()
        var runStart = 0
        var curRule: BakeFontFaceRule? = null
        var i = 0
        val n = text.length
        while (i < n) {
            val cp = Character.codePointAt(text, i)
            val step = Character.charCount(cp)
            // CSS Fonts 4: among rules covering `cp`, match by weight; later rule wins on tie.
            val covering = candidates.filter { it.coversCodePoint(cp) }
            val matched = if (covering.isNotEmpty()) {
                matchCssFontWeight(covering, weight)
            } else {
                matchCssFontWeight(candidates, weight)
            }
            if (i == 0) {
                curRule = matched
            } else if (matched !== curRule) {
                val tf = curRule?.let { instantiateRule(it, weight, italic, fontSynthesis) }
                    ?: BakeTypefaceCache.get(weight, italic, fontSynthesis)
                runs.add(BakeFontRun(runStart, i, tf))
                runStart = i
                curRule = matched
            }
            i += step
        }
        if (n > runStart) {
            val tf = curRule?.let { instantiateRule(it, weight, italic, fontSynthesis) }
                ?: BakeTypefaceCache.get(weight, italic, fontSynthesis)
            runs.add(BakeFontRun(runStart, n, tf))
        }
        return runs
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
            runCatching {
                val bytes = when {
                    rule.file != null -> BakeFontBytes.of(rule.file)
                    rule.assets != null && rule.assetPath != null ->
                        BakeFontBytes.of(rule.assets, rule.assetPackage, rule.assetPath)
                    else -> return null
                }
                val fb = Font.Builder(bytes)
                if (variation != null) {
                    fb.setFontVariationSettings(variation)
                }
                val declaredWeight = targetWeight.coerceIn(100, 900)
                val declaredSlant = if (rule.italic) FontStyle.FONT_SLANT_ITALIC else FontStyle.FONT_SLANT_UPRIGHT
                fb.setWeight(declaredWeight)
                fb.setSlant(declaredSlant)
                val font = fb.build()
                val primary = FontFamily.Builder(font).build()
                val tb = Typeface.CustomFallbackBuilder(primary)
                // Attach fallback script faces (e.g. Hebrew/Arabic) if registered.
                BakeTypefaceCache.addFallbackFamiliesTo(tb)
                tb.build()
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

    /**
     * Wraps `text` into a [SpannableString] with per-run [Typeface] spans for mixed
     * `unicode-range` measurement and `StaticLayout` line breaking.
     */
    fun toSpannable(text: String, runs: List<BakeFontRun>): CharSequence {
        if (runs.size <= 1) return text
        val sp = SpannableString(text)
        for (run in runs) {
            val s = run.start.coerceIn(0, text.length)
            val e = run.end.coerceIn(s, text.length)
            if (e <= s) continue
            val span: Any = if (Build.VERSION.SDK_INT >= 28) {
                TypefaceSpan(run.typeface)
            } else {
                CompatTypefaceSpan(run.typeface)
            }
            sp.setSpan(span, s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        return sp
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
