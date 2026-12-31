package com.bakenative

import android.graphics.Typeface

/**
 * A font file in a weight or slant that the file does not have, such as bold from a regular file.
 *
 * `Typeface.create(base, weight, italic)` keeps its results in a static cache under the native address of the
 * base. Nothing leaves that cache when the base is freed, so a later base at the same address gets the font of
 * another file (#1084). Android 10 can make the styled font without that call. On Android 9 this object keeps
 * every base for as long as the process lives, because the cache does so too.
 *
 * The number of bases stays small: one for each font file that a text ever used in another style, and for a
 * variable font with a synthetic slant one for each weight. The same file never adds a second one.
 */
internal object BakeStyledFonts {
    /** A font file as it was at [stamp], with its variation settings. */
    data class Base(val source: String, val stamp: Any?, val variation: String? = null)

    private val bases = HashMap<Base, Typeface>()

    /** How many bases are kept. */
    @get:Synchronized
    val kept: Int get() = bases.size

    /**
     * [direct] makes the styled font without a base. It is null on Android 9. When it fails, or without it,
     * [make] gives the base, unless there is one for [base] already. Null when the file cannot be read.
     */
    fun of(base: Base, weight: Int, italic: Boolean, direct: ((Int, Boolean) -> Typeface)?, make: () -> Typeface?): Typeface? {
        if (direct != null) runCatching { direct(weight, italic) }.getOrNull()?.let { return it }
        return synchronized(this) {
            val typeface = bases[base] ?: make()?.also { bases[base] = it }
            typeface?.let { Typeface.create(it, weight, italic) }
        }
    }
}
