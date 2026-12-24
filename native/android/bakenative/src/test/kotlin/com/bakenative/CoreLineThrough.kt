package com.bakenative

import kotlin.math.floor
import kotlin.math.max
import org.junit.rules.ExternalResource

/**
 * The core's line-through rule for JVM tests, which run without the native library. The tests of bake-core own the
 * rule, and `LineThroughDeviceTest` holds the library to numbers that Chromium gave.
 */
class CoreLineThrough : ExternalResource() {
    private val native = BakeLineThrough.rule

    override fun before() {
        BakeLineThrough.rule = BakeLineThrough.Rule { baseline, fontSize, ascent ->
            val thickness = max(1f, fontSize / 10f)
            val top = floor(baseline - ascent + 0.5f) + floor(2f * ascent / 3f - thickness / 2f + 0.5f)
            (top.toRawBits().toLong() shl 32) or (floor(thickness).toRawBits().toLong() and 0xFFFF_FFFFL)
        }
    }

    override fun after() {
        BakeLineThrough.rule = native
    }
}
