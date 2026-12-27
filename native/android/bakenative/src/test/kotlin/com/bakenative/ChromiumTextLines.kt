package com.bakenative

import kotlin.math.abs
import kotlin.math.round

/** A line of a text as Chromium drew it, in device px: from the baseline to its top, and its thickness. */
internal data class ChromiumTextLine(val top: Int, val thickness: Int)

/** The rows of `text-lines.tsv`. There is no rule here: a line that was not measured is an error. */
internal object ChromiumTextLines {
    /** Bake Parity Sans: `hhea` gives 2376 of 2048 units. */
    fun parityAscent(sizePx: Float): Int = round(sizePx * 2376f / 2048f).toInt()

    private class Row(val offset: String, val scale: Float, val size: Float, val ascent: Int, val line: ChromiumTextLine)

    private val rows = repositoryFile("native/rust/crates/bake-text/corpus/text-lines.tsv").readLines()
        .filterNot { it.startsWith("#") }.drop(1).map { it.split('\t') }
        .map { Row(it[1], it[2].toFloat(), it[3].toFloat(), it[4].toInt(), ChromiumTextLine(it[5].toInt(), it[6].toInt())) }

    fun lineThrough(sizePx: Float, ascentPx: Int, scale: Float) = find("-", sizePx, ascentPx, scale)

    /** [offset] in CSS px, `NaN` for `auto`. */
    fun underline(offset: Float, sizePx: Float, ascentPx: Int, scale: Float): ChromiumTextLine =
        find(if (offset.isNaN()) "auto" else offset.toString().removeSuffix(".0"), sizePx, ascentPx, scale)

    private fun find(offset: String, sizePx: Float, ascentPx: Int, scale: Float): ChromiumTextLine =
        rows.singleOrNull {
            it.offset == offset && it.scale == scale && it.ascent == ascentPx && abs(it.size * scale - sizePx) < 0.01f
        }?.line ?: throw AssertionError(
            "Chromium's line was not measured: offset $offset, $sizePx device px at ${scale}x, ascent $ascentPx",
        )
}
