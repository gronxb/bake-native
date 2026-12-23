package com.bakenative

import android.graphics.Typeface
import android.graphics.text.MeasuredText
import android.os.LocaleList
import android.text.TextPaint
import android.util.LruCache

/** Host-local LTR runs. Width and height affect fit and placement, never a run's glyphs.
 * Both paints use the same fixed flags and hinting. Color, shader and shadows are draw-only.
 */
internal class BakeTextLines {
    private data class Key(
        val text: String,
        val face: Typeface?,
        val size: Float,
        val spacing: Float,
        val features: String?,
        val locales: LocaleList,
    )

    private val lines = LruCache<Key, MeasuredText>(128)
    private var generation = fontGeneration
    internal var shapeCount = 0
        private set

    fun line(text: String, paint: TextPaint): MeasuredText? {
        BakeBenchCounts.text++
        if (text.isEmpty() || text.length > 1024) return null
        if (generation != fontGeneration) {
            lines.evictAll()
            generation = fontGeneration
        }
        val key = Key(text, paint.typeface, paint.textSize, paint.letterSpacing, paint.fontFeatureSettings, paint.textLocales)
        lines.get(key)?.let { return it }
        val chars = text.toCharArray()
        // drawTextRun has an explicit direction. Keep Canvas.drawText's bidi resolution
        // for mixed-direction labels even when their containing box is LTR.
        if (java.text.Bidi.requiresBidi(chars, 0, chars.size)) return null
        @Suppress("DEPRECATION") // The boolean overload also works on API 29-32.
        val shaped = MeasuredText.Builder(chars)
            .setComputeHyphenation(false)
            .setComputeLayout(true)
            .appendStyleRun(paint, text.length, false)
            .build()
        shapeCount++
        lines.put(key, shaped)
        return shaped
    }

    companion object {
        @Volatile var fontGeneration = 0L
            private set

        @Synchronized fun fontsChanged() { fontGeneration++ }
    }
}
