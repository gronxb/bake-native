package com.bakenative

import org.junit.rules.ExternalResource

/**
 * The core's font matching for JVM tests, which run without the native library: the answers in
 * `font-answers.json`, written from the core by `font_answers.rs` in bake-text, which also keeps them equal.
 */
internal class CoreFontAnswers : ExternalResource() {
    private class Family(val upright: List<Int>, val italic: List<Int>)

    private val text = CoreFontAnswers::class.java.getResource("/font-answers.json")!!.readText()
    private val families = Regex("""\{ "faces": \[(.*?)], "upright": \[(.*?)], "italic": \[(.*?)] }""").findAll(text)
        .associate { it.groupValues[1].ints() to Family(it.groupValues[2].ints(), it.groupValues[3].ints()) }
    private val native = BakeFontMatch.matcher

    val asked = Regex(""""asked": \[(.*?)]""").find(text)!!.groupValues[1].ints()

    /** How often the core was asked. */
    var questions = 0
        private set

    private fun String.ints() = split(",").map { it.trim().toInt() }

    override fun before() {
        BakeFontMatch.matcher = BakeFontMatch.Matcher { faces, weight, italic ->
            questions++
            val family = families[faces.toList()] ?: error("add ${faces.toList()} to FAMILIES in font_answers.rs")
            val at = asked.indexOf(weight)
            check(at >= 0) { "add the weight $weight to font-weights.json" }
            (if (italic) family.italic else family.upright)[at]
        }
    }

    override fun after() {
        BakeFontMatch.matcher = native
    }
}
