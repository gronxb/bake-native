package com.bakenative

import android.content.res.AssetManager
import java.io.File
import java.lang.ref.WeakReference

/** Where a bundle's files are: it gives the manifest and turns a face of it into a rule with its file. */
internal interface BakeFontSource {
    /** The same for every root that opens these files. Null when the files cannot be told from others. */
    val location: String?

    fun manifest(): String?

    /** Null when the bundle has no file for [entry]. */
    fun rule(entry: ParsedManifestFontFace): BakeFontFaceRule?
}

/** [fallback] gives the manifest when [dir] has none; the files still come from [dir]. */
internal class BakeFontDirectory(private val dir: File, private val fallback: BakeFontSource? = null) : BakeFontSource {
    override val location = "dir:" + runCatching { dir.canonicalPath }.getOrDefault(dir.absolutePath)

    override fun manifest(): String? = runCatching {
        val file = File(dir, "manifest.json")
        if (file.isFile) file.readText(Charsets.UTF_8) else fallback?.manifest()
    }.getOrNull()

    override fun rule(entry: ParsedManifestFontFace): BakeFontFaceRule? =
        entry.candidateUrls.map { File(dir, it) }.firstOrNull { it.isFile }?.let { entry.toRule(file = it) }
}

/**
 * [packagePath] is the installed APK. It stands for the files, because activities of one app can have
 * different [AssetManager] objects for them. Without a path, as in unit tests, nothing says whose files
 * they are, so no other root gets this set.
 */
internal class BakeFontAssets(
    private val assets: AssetManager,
    private val packagePath: String,
    private val prefix: String,
) : BakeFontSource {
    override val location = if (packagePath.isEmpty()) null else "assets:$packagePath!$prefix"

    override fun manifest(): String? = runCatching {
        assets.open("$prefix/manifest.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
    }.getOrNull()

    override fun rule(entry: ParsedManifestFontFace): BakeFontFaceRule? =
        entry.candidateUrls.firstOrNull()?.let { entry.toRule(assetPath = "$prefix/$it", assets = assets, assetPackage = packagePath) }
}

private fun ParsedManifestFontFace.toRule(
    file: File? = null,
    assetPath: String? = null,
    assets: AssetManager? = null,
    assetPackage: String = "",
) = BakeFontFaceRule(
    family = family,
    familyLower = familyLower,
    weightMin = weightMin,
    weightMax = weightMax,
    italic = italic,
    unicodeRanges = unicodeRanges,
    file = file,
    assetPath = assetPath,
    assets = assets,
    isVariable = isVariable,
    assetPackage = assetPackage,
)

/** The `@font-face` rules of one bundle, in the order of its manifest. */
internal class BakeBundleFonts(val rules: List<BakeFontFaceRule>)

/**
 * One [BakeBundleFonts] per bundle, for all roots that show it. Only the roots keep it alive.
 *
 * The manifest is part of the key: `bake build` and `bake dev` write the SHA-256 of every font file in it, so
 * a file replaced in the same place gives a new set.
 */
internal class BakeBundleFontsTable {
    private data class Key(val location: String, val manifest: String)

    private val sets = HashMap<Key, WeakReference<BakeBundleFonts>>()

    /** The number of sets a root still uses. */
    val liveCount: Int
        @Synchronized get() {
            dropReleased()
            return sets.size
        }

    @Synchronized
    fun open(source: BakeFontSource): BakeBundleFonts {
        dropReleased()
        val manifest = source.manifest()
        if (manifest.isNullOrBlank()) return BakeBundleFonts(emptyList())
        val key = source.location?.let { Key(it, manifest) }
        key?.let { sets[it]?.get() }?.let { return it }
        val entries = parseManifestFontEntries(manifest)
        val fonts = BakeBundleFonts(entries.mapNotNull(source::rule))
        // A missing file can still arrive: look again the next time.
        if (key != null && fonts.rules.size == entries.size) sets[key] = WeakReference(fonts)
        return fonts
    }

    private fun dropReleased() {
        sets.values.removeAll { it.get() == null }
    }

    companion object {
        val shared = BakeBundleFontsTable()
    }
}
