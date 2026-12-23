package com.bakenative

/** Test branch only, for tools/android-bench/scroll/moved.sh: how often the code that #488 changes ran. The same places count in both builds. */
object BakeBenchCounts {
    /** A line of text was looked up, measured or drawn. */
    @JvmField
    var text = 0

    /** A sticky view got its matrix. */
    @JvmField
    var matrix = 0

    /** A view read the opacity that a transition gives it. */
    @JvmField
    var opacity = 0
}
