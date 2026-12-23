package com.bakenative

import java.math.BigDecimal

/** The parts of one formatted number, as `formatToParts` gives them. Neighbouring literals are one part. */
internal class NumberParts {
    val types = ArrayList<String>()
    val texts = ArrayList<String>()
    /** The power of ten that a notation shows beside the digits. */
    var exponent = 0

    fun add(type: String, text: String) {
        if (text.isEmpty()) return
        if (type == "literal" && types.lastOrNull() == type) {
            texts[texts.lastIndex] += text
        } else {
            types.add(type)
            texts.add(text)
        }
    }

    /** [text] as [type]; the spaces and direction marks around it are literals. */
    fun addTrimmed(type: String, text: String) {
        val start = text.indexOfFirst { !isAround(it) }
        if (start < 0) return add("literal", text)
        val end = text.indexOfLast { !isAround(it) } + 1
        add("literal", text.substring(0, start))
        add(type, text.substring(start, end))
        add("literal", text.substring(end))
    }

    fun addAll(other: NumberParts, from: Int = 0, to: Int = other.types.size) {
        for (i in from until to) add(other.types[i], other.texts[i])
    }

    val firstDigits get() = types.indexOfFirst(::isDigits)
    val lastDigits get() = types.indexOfLast(::isDigits)

    /** The number that the digits show, without its sign, exponent or unit; null when a word says it ("mille"). */
    fun shownValue(): BigDecimal? {
        val s = StringBuilder()
        for (i in types.indices) when (types[i]) {
            "integer", "fraction" -> texts[i].codePoints().forEach { s.append(Character.digit(it, 10)) }
            "decimal" -> s.append('.')
        }
        return if (s.isEmpty()) null else BigDecimal(s.toString())
    }

    private fun isDigits(type: String) = type == "integer" || type == "group" || type == "decimal" || type == "fraction"

    private fun isAround(c: Char) = Character.isSpaceChar(c) || Character.getType(c) == Character.FORMAT.toInt()
}

/**
 * From the first digit of [text] to its last one; null when a word says the number. By code point: the digits of
 * Chakma are outside the 16-bit characters.
 */
internal fun digitRange(text: String): IntRange? {
    var first = -1
    var last = -1
    var i = 0
    while (i < text.length) {
        val c = text.codePointAt(i)
        val end = i + Character.charCount(c)
        if (Character.isDigit(c)) {
            if (first < 0) first = i
            last = end - 1
        }
        i = end
    }
    return if (first < 0) null else first..last
}
