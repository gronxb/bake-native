package com.bakenative

import android.graphics.Typeface
import android.util.Log
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.Collections
import java.util.WeakHashMap

/**
 * Splits [text] by the font that has each character: 0 is the primary font, 1.. the fallback fonts in
 * order. Android 10 does this inside a typeface with fallback fonts, so these are its rules
 * (`FontCollection::itemize` in minikin). A character takes the first font that has it. Joiners and other
 * format characters never change the font, and marks and common punctuation keep it when it has them. A
 * mark that only another font has takes the character before it along. As there, a joined emoji whose
 * parts are in two fonts is split. A character no font has stays with the primary font, which asks the
 * system fonts. [emit] gets each run once, in order.
 */
internal inline fun splitByFont(
    text: String,
    start: Int,
    end: Int,
    fonts: Int,
    has: (font: Int, codePoint: Int) -> Boolean,
    emit: (start: Int, end: Int, font: Int) -> Unit,
) {
    // No font yet: format characters at the start go with the first character that needs one.
    var current = -1
    var runStart = start
    var previous = 0
    var i = start
    while (i < end) {
        val codePoint = text.codePointAt(i)
        val attached = isMark(codePoint) || (isEmojiModifier(codePoint) && previous >= 0x261d)
        val stays = needsNoFont(codePoint) ||
            (current >= 0 && (isMark(codePoint) || isShared(codePoint)) && has(current, codePoint))
        if (!stays) {
            var font = 0
            while (font < fonts && !has(font, codePoint)) font++
            if (font == fonts) font = 0
            if (font != current && current >= 0) {
                val from = if (attached && has(font, previous)) i - Character.charCount(previous) else i
                if (from > runStart) emit(runStart, from, current)
                runStart = from
            }
            current = font
        }
        previous = codePoint
        i += Character.charCount(codePoint)
    }
    if (end > runStart) emit(runStart, end, maxOf(current, 0))
}

internal fun isMark(codePoint: Int): Boolean = when (Character.getType(codePoint)) {
    Character.NON_SPACING_MARK.toInt(), Character.ENCLOSING_MARK.toInt(), Character.COMBINING_SPACING_MARK.toInt() -> true
    else -> false
}

internal fun isEmojiModifier(codePoint: Int): Boolean = codePoint in 0x1f3fb..0x1f3ff

/** Format characters and variation selectors: the shaper handles them without a glyph. */
internal fun needsNoFont(codePoint: Int): Boolean = when (codePoint) {
    0xad, 0x34f, 0x61c, 0xfeff, in 0x200c..0x200f, in 0x202a..0x202e, in 0x2066..0x2069,
    in 0xfe00..0xfe0f, in 0xe0100..0xe01ef -> true
    else -> false
}

/** Punctuation and signs that many fonts have. */
internal fun isShared(codePoint: Int): Boolean = when (codePoint) {
    '!'.code, ','.code, '-'.code, '.'.code, ':'.code, ';'.code, '?'.code,
    0xa0, 0x2010, 0x2011, 0x202f, 0x2640, 0x2642, 0x2695 -> true
    else -> false
}

/**
 * The bundled fonts on Android 9, where a typeface can hold only one of our files. It picks the file for a
 * weight and a style, and gives the text runs that need another registered font. The caller holds the lock.
 */
internal class BakeScriptFallback {
    private class Face(val rule: BakeFontFaceRule, val font: BakeFontFile) {
        private val base: Typeface? by lazy { runCatching { Typeface.createFromFile(rule.file) }.getOrNull() }
        private val styled = HashMap<Int, Typeface>()

        /** The system makes it bold or slanted when the file is not. */
        fun typeface(weight: Int, italic: Boolean): Typeface? {
            val base = base ?: return null
            return styled.getOrPut(weight * 2 + if (italic) 1 else 0) {
                val same = weight == font.weight && italic == font.italic
                (if (same) base else Typeface.create(base, weight, italic)).also { remember(it, rule.file!!.path) }
            }
        }
    }

    private val faces = HashMap<String, Face?>()

    /** Reads the file now, when it is registered, so no draw has to. */
    fun register(file: File) {
        BakeFontFiles.need()
        BakeFontFiles.offer(file.path) { mapFile(file) }
        val font = BakeFontFiles[file.path]
        faces[file.path] = font?.let {
            Face(BakeFontFaceRule("", "", it.weight, it.weight, it.italic, emptyList(), file, null, null, false), it)
        }
    }

    /** Null when one of the files cannot be read: then the family is used as without this class. */
    private fun allFaces(files: List<File>): List<Face>? = files.map { faces[it.path] ?: return null }

    fun hasBold(files: List<File>): Boolean = allFaces(files)?.any { it.font.weight >= 600 } == true

    fun hasItalic(files: List<File>): Boolean = allFaces(files)?.any { it.font.italic } == true

    private fun pick(files: List<File>, weight: Int, italic: Boolean): Face? {
        val all = allFaces(files) ?: return null
        val styled = all.filter { it.font.italic == italic }.ifEmpty { all }
        val rule = matchCssFontWeight(styled.map { it.rule }, weight) ?: return null
        return styled.first { it.rule === rule }
    }

    /** The typeface of the file that is closest to the weight and the style. */
    fun typeface(files: List<File>, weight: Int, italic: Boolean): Typeface? =
        pick(files, weight, italic)?.typeface(weight, italic)

    /**
     * [runs] split where a font of [families] has a character that the run's own font lacks, or [runs]
     * itself. A run of a font whose characters are not known, such as a system font or a file that cannot be
     * read, stays as it is.
     */
    fun split(
        text: String,
        runs: List<BakeFontRun>,
        families: List<List<File>>,
        weight: Int,
        italic: Boolean,
    ): List<BakeFontRun> {
        if (families.isEmpty()) return runs
        var picked: List<Face>? = null
        var out: ArrayList<BakeFontRun>? = null
        for ((index, run) in runs.withIndex()) {
            val own = sources[run.typeface]?.let { BakeFontFiles[it] }
            if (own == null) {
                out?.add(run)
                continue
            }
            val fallbacks = picked ?: families.mapNotNull { pick(it, weight, italic) }.also { picked = it }
            splitByFont(text, run.start, run.end, fallbacks.size + 1, { font, codePoint ->
                (if (font == 0) own else fallbacks[font - 1].font).covers(codePoint)
            }) { start, end, font ->
                if (font != 0 && out == null) {
                    out = ArrayList<BakeFontRun>().also { list ->
                        list.addAll(runs.subList(0, index))
                        if (start > run.start) list.add(BakeFontRun(run.start, start, run.typeface))
                    }
                }
                val typeface = if (font == 0) null else fallbacks[font - 1].typeface(weight, italic)
                out?.add(BakeFontRun(start, end, typeface ?: run.typeface))
            }
        }
        return out ?: runs
    }

    companion object {
        private val sources = Collections.synchronizedMap(WeakHashMap<Typeface, String>())

        /** Notes which file of [BakeFontFiles] a typeface was made from. */
        fun remember(typeface: Typeface, id: String) {
            sources[typeface] = id
        }

        fun mapFile(file: File): ByteBuffer =
            RandomAccessFile(file, "r").use { it.channel.map(FileChannel.MapMode.READ_ONLY, 0, it.length()) }
    }
}

/**
 * What the bundled font files say, each read once. Fonts in the app's assets matter only when a font file
 * is registered that can fill their gaps, so they wait for the first one.
 */
internal object BakeFontFiles {
    private val files = HashMap<String, BakeFontFile?>()
    private val waiting = LinkedHashMap<String, () -> ByteBuffer>()
    private var needed = false

    @Synchronized
    fun offer(id: String, open: () -> ByteBuffer) {
        if (id in files) return
        if (needed) read(id, open) else waiting[id] = open
    }

    @Synchronized
    fun need() {
        if (needed) return
        needed = true
        for ((id, open) in waiting) read(id, open)
        waiting.clear()
    }

    @Synchronized
    operator fun get(id: String): BakeFontFile? = files[id]

    private fun read(id: String, open: () -> ByteBuffer) {
        val start = System.nanoTime()
        val font = runCatching { readBakeFontFile(open()) }.getOrNull()
        files[id] = font
        if (font == null) {
            Log.w("BakeNative", "Cannot read the characters of the font $id. It is used, but no other bundled font fills its gaps.")
        } else if (Log.isLoggable("BakeNative", Log.DEBUG)) {
            Log.d("BakeNative", "Read the characters of the font $id in ${(System.nanoTime() - start) / 1000} us")
        }
    }
}
