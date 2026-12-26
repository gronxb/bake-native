package com.bakenative

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToInt
import org.junit.rules.ExternalResource

/**
 * The core's answers for JVM tests, which run without the native library: the rows Chromium drew. A text that was not
 * measured fails its test. `text_lines.rs` of bake-core and `DecorationLinesDeviceTest` hold the core to the same rows.
 */
class CoreDecorationLines : ExternalResource() {
    private val native = BakeDecorationLines.rule

    /** How often the core was asked. */
    var questions = 0
        private set

    var lastBaseline = Float.NaN
        private set

    // Rust f32::round sends a tie away from zero. The corpus has whole device-pixel ascents.
    private fun grid(value: Float): Float {
        val magnitude = (abs(value) * 64f).roundToInt() / 64f
        return if (value < 0f) -magnitude else magnitude
    }

    override fun before() {
        BakeDecorationLines.rule = BakeDecorationLines.Rule { baseline, fontSize, ascent, underlineOffset, scale ->
            questions++
            lastBaseline = baseline
            val measured = grid(ascent)
            val ascentPx = measured.toInt()
            check(measured == ascentPx.toFloat()) { "Unmeasured fractional ascent: $ascent" }
            val underline = ChromiumTextLines.underline(underlineOffset, fontSize, ascentPx, scale)
            val lineThrough = ChromiumTextLines.lineThrough(fontSize, ascentPx, scale)
            val row = floor(grid(baseline) - measured + 0.5f).toLong() + ascentPx
            ((row + underline.top) shl 40) or (((row + lineThrough.top) and 0xFF_FFFF) shl 16) or
                underline.thickness.toLong()
        }
    }

    override fun after() {
        BakeDecorationLines.rule = native
    }
}
