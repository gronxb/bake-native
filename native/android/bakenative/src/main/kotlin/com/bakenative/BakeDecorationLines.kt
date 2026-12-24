package com.bakenative

/** Where an underline and a line-through are painted. The core says it (`decoration_lines`), as on every other host. */
internal object BakeDecorationLines {
    /**
     * Whole device px, y down, in one number, so that a draw makes no object. The baseline, the font size and the
     * ascent that placed the baseline are device px. The offset is CSS px, `NaN` for `auto`.
     */
    fun interface Rule {
        fun lines(baseline: Float, fontSize: Float, ascent: Float, underlineOffset: Float, scale: Float): Long
    }

    /** JVM tests run without the native library and set their own. */
    @Volatile
    var rule = Rule { baseline, fontSize, ascent, underlineOffset, scale ->
        BakeNativeRootView.ensureLibsLoaded()
        nativeLines(baseline, fontSize, ascent, underlineOffset, scale)
    }

    fun underlineTop(lines: Long): Float = (lines shr 40).toFloat()

    fun lineThroughTop(lines: Long): Float = (lines shl 24 shr 40).toFloat()

    fun thickness(lines: Long): Float = (lines and 0xFFFF).toFloat()

    @JvmStatic private external fun nativeLines(
        baseline: Float, fontSize: Float, ascent: Float, underlineOffset: Float, scale: Float,
    ): Long
}
