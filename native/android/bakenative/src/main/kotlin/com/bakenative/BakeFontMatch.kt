package com.bakenative

/** Which faces draw a style, and in which order. The rule is the core's (CSS Fonts 4), as on every other host. */
internal object BakeFontMatch {
    /** [faces] holds three ints per face: lowest weight, highest weight, 1 for italic. */
    fun interface Matcher {
        fun match(faces: IntArray, weight: Int, italic: Boolean): Int
    }

    /** See [nativeChain]. */
    fun interface Chains {
        fun chain(faceFamilies: Array<String>, faces: IntArray, families: Array<String>, weight: Int, italic: Boolean): IntArray
    }

    /** JVM tests run without the native library and set their own. */
    @Volatile
    var matcher = Matcher { faces, weight, italic ->
        BakeNativeRootView.ensureLibsLoaded()
        nativeMatch(faces, weight, italic)
    }

    /** As [matcher]. */
    @Volatile
    var chains = Chains { faceFamilies, faces, families, weight, italic ->
        BakeNativeRootView.ensureLibsLoaded()
        nativeChain(faceFamilies, faces, families, weight, italic)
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

    /** The fonts of a `font-family` list, see [nativeChain]. */
    fun chain(rules: List<BakeFontFaceRule>, families: List<String>, weight: Int, italic: Boolean): IntArray {
        // Without a face of the app there is nothing to match.
        if (rules.isEmpty()) return IntArray(families.size) { -1 - it }
        val faces = IntArray(rules.size * 3)
        rules.forEachIndexed { i, rule ->
            faces[i * 3] = rule.weightMin
            faces[i * 3 + 1] = rule.weightMax
            faces[i * 3 + 2] = if (rule.italic) 1 else 0
        }
        return chains.chain(Array(rules.size) { rules[it].family }, faces, families.toTypedArray(), weight, italic)
    }

    @JvmStatic private external fun nativeMatch(faces: IntArray, weight: Int, italic: Boolean): Int

    /**
     * The order in which a character looks for its font. [faceFamilies] has the family of each of [faces]. The answer
     * has the index of a face, or `-1 - index` of a family in [families] that none of the faces belongs to.
     */
    @JvmStatic private external fun nativeChain(
        faceFamilies: Array<String>, faces: IntArray, families: Array<String>, weight: Int, italic: Boolean,
    ): IntArray
}
