package com.bakenative

import android.icu.text.NumberFormat
import java.text.Format

/** The type that `formatToParts` gives each of ICU's fields, on every Android level. */
internal object NumberFields {
    /** The most specific field first: a group separator is also inside the integer. */
    private val fields = arrayOf<Format.Field>(
        NumberFormat.Field.GROUPING_SEPARATOR,
        NumberFormat.Field.DECIMAL_SEPARATOR,
        NumberFormat.Field.EXPONENT_SYMBOL,
        NumberFormat.Field.EXPONENT_SIGN,
        NumberFormat.Field.EXPONENT,
        NumberFormat.Field.SIGN,
        NumberFormat.Field.PERCENT,
        NumberFormat.Field.PERMILLE,
        NumberFormat.Field.CURRENCY,
        NumberFormat.Field.FRACTION,
        NumberFormat.Field.INTEGER,
    )
    private val types = arrayOf(
        "group", "decimal", "exponentSeparator", "exponentMinusSign", "exponentInteger", "sign",
        "percentSign", "permilleSign", "currency", "fraction", "integer",
    )

    /** The place of [field] in the order above, the lowest wins; -1 when it is not there. */
    fun rank(field: Format.Field): Int = fields.indexOf(field)

    /** The type of the field with this [rank] in the text of [x]. */
    fun type(rank: Int, x: Double): String = when (val type = types[rank]) {
        "sign" -> if (x < 0 || (x == 0.0 && 1.0 / x < 0)) "minusSign" else "plusSign"
        "integer" -> if (x.isNaN()) "nan" else if (x.isInfinite()) "infinity" else type
        else -> type
    }

    /** The type of a character that has all of these [attributes]. */
    fun type(attributes: Set<Any>, x: Double): String {
        for (rank in fields.indices) if (fields[rank] in attributes) return type(rank, x)
        return "literal"
    }
}
