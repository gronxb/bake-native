package com.bakenative

import android.content.res.AssetManager
import android.graphics.Typeface
import android.os.Build
import com.bakenative.newer.Fonts29
import java.io.File
import java.nio.ByteBuffer

/** A font file in a folder or in the assets of an APK. Equal when it is the same file. */
internal sealed interface BakeFontFile {
    /** Names the file, as [BakeFontFaceRule.sourceId] does. */
    val source: String

    /** False when the file was deleted. */
    val exists: Boolean

    /** The shared bytes. Throws when the file cannot be read. */
    fun bytes(): ByteBuffer

    /** The characters the font has itself. */
    fun glyphs(): BakeGlyphs

    /** The font as Android 9 reads it, which knows no fonts from bytes. */
    fun typefaceBelow29(): Typeface

    /** Null when the file cannot be read. */
    fun typeface(): Typeface? =
        runCatching { if (Build.VERSION.SDK_INT >= 29) Fonts29.typeface(bytes()) else typefaceBelow29() }.getOrNull()

    data class InFolder(val path: String) : BakeFontFile {
        private val file get() = File(path)
        override val source get() = path
        override val exists get() = file.isFile
        override fun bytes() = BakeFontBytes.of(file)
        override fun glyphs() = BakeFontCoverages.of(file)
        override fun typefaceBelow29(): Typeface = Typeface.createFromFile(file)
    }

    /** [packagePath] is the APK. Activities of one app can have different [AssetManager] objects for it. */
    class InAssets(
        private val assets: AssetManager,
        private val packagePath: String,
        private val path: String,
    ) : BakeFontFile {
        override val source = BakeFontBytes.assetSource(packagePath, path)

        /** Made once: the file cannot change while the app runs. */
        private val made by lazy { super.typeface() }
        override fun typeface() = made
        override val exists get() = true
        override fun bytes() = BakeFontBytes.of(assets, packagePath, path)
        override fun glyphs() = BakeFontCoverages.of(assets, packagePath, path)
        override fun typefaceBelow29(): Typeface = Typeface.createFromAsset(assets, path)
        override fun equals(other: Any?) = other is InAssets && other.source == source
        override fun hashCode() = source.hashCode()
    }
}
