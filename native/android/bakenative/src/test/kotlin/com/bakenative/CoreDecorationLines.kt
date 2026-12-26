package com.bakenative

import kotlin.math.round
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

    override fun before() {
        BakeDecorationLines.rule = BakeDecorationLines.Rule { baseline, fontSize, ascent, underlineOffset, scale ->
            questions++
            lastBaseline = baseline
            val ascentPx = round(ascent).toInt()
            val underline = ChromiumTextLines.underline(underlineOffset, fontSize, ascentPx, scale)
            val lineThrough = ChromiumTextLines.lineThrough(fontSize, ascentPx, scale)
            val fromTop = kotlin.math.floor(baseline + 0.5f).toLong()
            ((fromTop + underline.top) shl 40) or (((fromTop + lineThrough.top) and 0xFF_FFFF) shl 16) or
                underline.thickness.toLong()
        }
    }

    override fun after() {
        BakeDecorationLines.rule = native
    }
}
