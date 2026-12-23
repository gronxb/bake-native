package com.bakenative

import android.graphics.Typeface
import android.os.Build
import android.os.LocaleList
import android.text.TextPaint
import android.util.LruCache
import com.bakenative.newer.Text29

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

    private val lines = LruCache<Key, Any>(128)
    private var generation = fontGeneration
    internal var shapeCount = 0
        private set

    /** The shaped line for [Text29], or null when the paint measures and draws the text: always so on Android 9. */
    fun line(text: String, paint: TextPaint): Any? {
        BakeBenchCounts.text++
        if (Build.VERSION.SDK_INT < 29) return null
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
        val shaped = Text29.shape(chars, paint)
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
