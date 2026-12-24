package com.bakenative

/** Where a line-through is painted. The rule is the core's (`compute_line_through_rect`), as on every other host. */
internal object BakeLineThrough {
    /** CSS px in, and out as two float bit patterns: the top in the high half, the thickness in the low half. */
    fun interface Rule {
        fun rect(baseline: Float, fontSize: Float, ascent: Float): Long
    }

    /** JVM tests run without the native library and set their own. */
    @Volatile
    var rule = Rule { baseline, fontSize, ascent ->
        BakeNativeRootView.ensureLibsLoaded()
        nativeRect(baseline, fontSize, ascent)
    }

    /**
     * Gives [use] the top and the bottom in physical px. All lengths are physical px. [ascentPx] is the ascent that
     * placed the baseline: rounded to a whole px.
     */
    inline fun <T> px(
        baselinePx: Float, fontSizePx: Float, ascentPx: Float, density: Float, use: (top: Float, bottom: Float) -> T,
    ): T {
        val d = if (density.isFinite() && density > 0f) density else 1f
        val rect = rule.rect(baselinePx / d, fontSizePx / d, ascentPx / d)
        val top = Float.fromBits((rect ushr 32).toInt())
        return use(top * d, (top + Float.fromBits(rect.toInt())) * d)
    }

    @JvmStatic private external fun nativeRect(baseline: Float, fontSize: Float, ascent: Float): Long
}
