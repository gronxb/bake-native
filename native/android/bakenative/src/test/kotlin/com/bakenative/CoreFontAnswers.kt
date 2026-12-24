package com.bakenative

import org.junit.rules.ExternalResource

/**
 * The core's font matching for JVM tests, which run without the native library: the answers in
 * `font-answers.json`, written from the core by `font_answers.rs` in bake-text, which also keeps them equal.
 */
class CoreFontAnswers : ExternalResource() {
    private class Family(val upright: List<Int>, val italic: List<Int>)

    private val text = CoreFontAnswers::class.java.getResource("/font-answers.json")!!.readText()
    private val families = Regex("""\{ "faces": \[(.*?)], "upright": \[(.*?)], "italic": \[(.*?)] }""").findAll(text)
        .associate { it.groupValues[1].ints() to Family(it.groupValues[2].ints(), it.groupValues[3].ints()) }
    private val native = BakeFontMatch.matcher
    private val nativeChains = BakeFontMatch.chains

    val asked = Regex(""""asked": \[(.*?)]""").find(text)!!.groupValues[1].ints()

    /** How often the core was asked. */
    var questions = 0
        private set

    private fun String.ints() = split(",").map { it.trim().toInt() }

    override fun before() {
        BakeFontMatch.matcher = BakeFontMatch.Matcher { faces, weight, italic ->
            questions++
            answer(faces.toList(), weight, italic)
        }
        BakeFontMatch.chains = BakeFontMatch.Chains { faceFamilies, faces, families, weight, italic ->
            questions++
            families.flatMapIndexed { i, family ->
                val own = faceFamilies.indices.filter { faceFamilies[it].equals(family, ignoreCase = true) }
                if (own.isEmpty()) listOf(-1 - i) else own.sameStyle(faces.toList().chunked(3), weight, italic)
            }.toIntArray()
        }
    }

    private fun answer(faces: List<Int>, weight: Int, italic: Boolean): Int {
        if (faces.size == 3) return 0
        val family = families[faces] ?: error("add $faces to FAMILIES in font_answers.rs")
        val at = asked.indexOf(weight)
        check(at >= 0) { "add the weight $weight to font-weights.json" }
        return (if (italic) family.italic else family.upright)[at]
    }

    /** The recorded face, and every other face with its numbers, the last one first. */
    private fun List<Int>.sameStyle(faces: List<List<Int>>, weight: Int, italic: Boolean): List<Int> {
        val best = this[answer(flatMap { faces[it] }, weight, italic)]
        return filter { faces[it] == faces[best] }.reversed()
    }

    override fun after() {
        BakeFontMatch.matcher = native
        BakeFontMatch.chains = nativeChains
    }
}
