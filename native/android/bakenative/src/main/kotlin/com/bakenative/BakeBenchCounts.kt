package com.bakenative

/** Test branch only, calls through the scroll paths under comparison. The same places count in both builds. */
object BakeBenchCounts {
    /** A line of text was looked up, measured or drawn. */
    @JvmField
    var text = 0

    /** A sticky view got its matrix. */
    @JvmField
    var matrix = 0

    /** A view read or set the opacity that a transition gives it. */
    @JvmField
    var opacity = 0
}
