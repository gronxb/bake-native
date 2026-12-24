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

    /** The index of the face that draws the style, the last declared of equal ones. [faces] is not empty. */
    inline fun <T> match(
        faces: List<T>, weight: Int, italic: Boolean, min: (T) -> Int, max: (T) -> Int, isItalic: (T) -> Boolean,
    ): Int {
        if (faces.size == 1) return 0
        val numbers = IntArray(faces.size * 3)
        faces.forEachIndexed { i, face ->
            numbers[i * 3] = min(face)
            numbers[i * 3 + 1] = max(face)
            numbers[i * 3 + 2] = if (isItalic(face)) 1 else 0
        }
        return matcher.match(numbers, weight, italic).coerceAtLeast(0)
    }

    /** [rules] of one family that draw the style's slant, best weight first. */
    fun order(rules: List<BakeFontFaceRule>, weight: Int, italic: Boolean): List<BakeFontFaceRule> {
        val left = rules.toMutableList()
        val best = left.removeAt(match(left, weight, italic, { it.weightMin }, { it.weightMax }, { it.italic }))
        left.removeAll { it.italic != best.italic }
        val order = arrayListOf(best)
        while (left.isNotEmpty()) {
            order += left.removeAt(match(left, weight, italic, { it.weightMin }, { it.weightMax }, { it.italic }))
        }
        return order
    }

    @JvmStatic private external fun nativeMatch(faces: IntArray, weight: Int, italic: Boolean): Int
}
