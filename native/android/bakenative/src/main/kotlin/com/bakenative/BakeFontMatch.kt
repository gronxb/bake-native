package com.bakenative

/** Which face of a family draws a style. The rule is the core's (CSS Fonts 4), as on every other host. */
internal object BakeFontMatch {
    /** [faces] holds three ints per face: lowest weight, highest weight, 1 for italic. */
    fun interface Matcher {
        fun match(faces: IntArray, weight: Int, italic: Boolean): Int
    }

    /** JVM tests run without the native library and set their own. */
    @Volatile
    var matcher = Matcher { faces, weight, italic ->
        BakeNativeRootView.ensureLibsLoaded()
        nativeMatch(faces, weight, italic)
    }

    /** The index of the face, the last declared of equal ones; -1 without faces. */
    fun match(faces: IntArray, weight: Int, italic: Boolean): Int = when (faces.size) {
        0 -> -1
        3 -> 0
        else -> matcher.match(faces, weight, italic)
    }

    @JvmStatic private external fun nativeMatch(faces: IntArray, weight: Int, italic: Boolean): Int
}
