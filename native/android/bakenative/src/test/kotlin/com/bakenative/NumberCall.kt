package com.bakenative

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** The message that Hermes sends for one number. [textOnly] is 1.0 for `format()`; null is a Hermes from before that field. */
internal fun numberRequest(locale: String, skeleton: String, bits: Long, textOnly: Double? = null): ByteArray {
    val strings = listOf(locale, skeleton).map { it.toByteArray() }
    val request = ByteBuffer.allocate(strings.sumOf { it.size + 4 } + if (textOnly == null) 8 else 16).order(ByteOrder.LITTLE_ENDIAN)
    for (s in strings) request.putInt(s.size).put(s)
    request.putLong(bits)
    if (textOnly != null) request.putDouble(textOnly)
    return request.array()
}

/** One set of options for each way to write a number, for the tests of what is kept and what is made anew. */
internal val numberSkeletons = listOf(
    ".### rounding-mode-half-up",
    ".### rounding-mode-half-up sign-always",
    "percent scale/100 precision-integer rounding-mode-half-up",
    "currency/KRW precision-integer rounding-mode-half-up",
    "currency/KRW unit-width-full-name precision-integer rounding-mode-half-up",
    "currency/KRW compact-short rounding-mode-half-up",
    "compact-short rounding-mode-half-up",
    "measure-unit/length-kilometer unit-width-short .### rounding-mode-half-up",
)

/** One number through the function that Hermes calls: the parts as type and text, or null for no answer. */
internal fun numberParts(locale: String, skeleton: String, bits: Long, textOnly: Double? = null): List<Pair<String, String>>? {
    val answer = ByteBuffer.wrap(BakeNativeIntl.numberFormat(numberRequest(locale, skeleton, bits, textOnly)) ?: return null).order(ByteOrder.LITTLE_ENDIAN)
    fun str() = ByteArray(answer.int).also { answer.get(it) }.toString(Charsets.UTF_8)
    return buildList { while (answer.hasRemaining()) add(str() to str()) }
}

/** Locale, currency -> the symbol and the parts for -12345.678 where Chromium writes the currency twice (currency-names.tsv). */
internal val currencyNames: Map<Pair<String, String>, Pair<String, String>> by lazy {
    numberTable("currency-names.tsv").associate { (it[1] to it[2]) to (it[3] to it[4]) }
}

/** The rows of a table in resources/intl-numbers. */
internal fun numberTable(file: String): List<List<String>> =
    checkNotNull(BakeNativeIntl::class.java.getResource("/intl-numbers/$file")).readText().lines()
        .filter { it.isNotEmpty() && !it.startsWith("#") }.map { it.split('\t') }

/** A text with every space that is not U+0020 spelled out, as in the tables. */
internal fun visible(s: String) = s.map { c ->
    if (c != ' ' && (Character.isSpaceChar(c) || Character.getType(c) == Character.FORMAT.toInt())) "\\u%04x".format(c.code) else c
}.joinToString("")

/**
 * Why [shown] is not right for Chromium's parts of a currency name. [symbol] is set when currency-names.tsv has a row, and
 * then the row must be needed: Chromium writes the currency twice, and we write it once.
 */
internal fun nameFault(symbol: String?, chromium: String, shown: String): String? {
    val all = chromium.split('|').joinToString("") { it.substringAfter(':') }
    val expected = if (symbol == null) all else nameOnce(symbol, chromium)
    return if (symbol != null && expected == all) "a row that is not needed" else if (shown != expected) "$shown, not $expected" else null
}

/** Chromium's text with the currency once: its sign and number, a space and the name, which is the last currency part. */
internal fun nameOnce(symbol: String, chromium: String): String {
    val parts = chromium.split('|').map { it.substringBefore(':') to it.substringAfter(':') }
    val number = parts.filter { it.first != "currency" && it.first != "literal" }.joinToString("") { it.second }
    val name = parts.last { it.first == "currency" }.second
    // pt-CV has both in one part: "US$ dólares".
    return "$number ${name.removePrefix("$symbol ")}"
}
