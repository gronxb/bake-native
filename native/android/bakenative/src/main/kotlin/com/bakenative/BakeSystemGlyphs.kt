package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.util.SparseBooleanArray
import android.util.Xml
import com.bakenative.newer.Text31
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.nio.channels.FileChannel
import org.xmlpull.v1.XmlPullParser

/**
 * The characters of a generic family's own font. The system's fallback fonts do not count: in `serif, "My Korean"`
 * the app's font comes before them.
 */
internal class BakeSystemGlyphs(private val family: String, private val typeface: Typeface) : BakeGlyphs {
    private val glyphs by lazy(LazyThreadSafetyMode.NONE) { BakeSystemFonts.glyphs(family, typeface) ?: WithFallbacks(typeface) }

    /** Every generic family has ASCII, and most texts ask for nothing else. */
    override fun has(codePoint: Int): Boolean = codePoint in 0x20..0x7e || glyphs.has(codePoint)

    /** When the font's file is not found: then a family after the generic one is not asked for these characters. */
    private class WithFallbacks(typeface: Typeface) : BakeGlyphs {
        private val paint = Paint().also { it.typeface = typeface }
        private val known = SparseBooleanArray()

        override fun has(codePoint: Int): Boolean {
            val index = known.indexOfKey(codePoint)
            if (index >= 0) return known.valueAt(index)
            return paint.hasGlyph(String(Character.toChars(codePoint))).also { known.put(codePoint, it) }
        }
    }
}

/** Asks [read] once for each family. Its null stays too: the files of the system do not change while the app runs. */
internal class BakeFamilyGlyphs(private val read: (family: String, typeface: Typeface) -> BakeGlyphs?) {
    private val known = HashMap<String, BakeGlyphs?>()

    @Synchronized
    fun of(family: String, typeface: Typeface): BakeGlyphs? {
        // Not `getOrPut`: it takes a null for a missing answer and asks again.
        if (!known.containsKey(family)) known[family] = read(family, typeface)
        return known[family]
    }
}

internal object BakeSystemFonts {
    private val known = BakeFamilyGlyphs(::read)

    /** Null when the font of [family] is not found or cannot be read. All weights of a family have the same characters. */
    fun glyphs(family: String, typeface: Typeface): BakeGlyphs? = known.of(family, typeface)

    private fun read(family: String, typeface: Typeface): BakeGlyphs? =
        runCatching {
            val bytes = if (Build.VERSION.SDK_INT >= 31) {
                Text31.fontOf('a', typeface)
            } else {
                // The list of these versions is final. From Android 12 the system says itself which font it takes.
                File("/system/etc/fonts.xml").inputStream().use { fileOf(family, it) }?.let { name ->
                    FileInputStream(File("/system/fonts", name)).use {
                        it.channel.map(FileChannel.MapMode.READ_ONLY, 0, it.channel.size())
                    }
                }
            }
            bytes?.let(BakeFontCoverage::read)
        }.getOrNull()

    /** The first upright font of [family] in the system's `fonts.xml`. */
    internal fun fileOf(family: String, list: InputStream): String? {
        val xml = Xml.newPullParser().apply { setInput(list, null) }
        var inside = false
        while (true) {
            when (xml.next()) {
                XmlPullParser.END_DOCUMENT -> return null
                XmlPullParser.START_TAG -> when (xml.name) {
                    "family" -> inside = xml.getAttributeValue(null, "name") == family
                    "font" -> if (inside && xml.getAttributeValue(null, "style") != "italic") {
                        // The name is the text before an `<axis>`.
                        if (xml.next() == XmlPullParser.TEXT) return xml.text.trim().ifEmpty { null }
                    }
                }
                XmlPullParser.END_TAG -> if (xml.name == "family") inside = false
            }
        }
    }
}
