package com.bakenative.newer

import android.icu.number.FormattedNumber
import android.icu.number.IntegerWidth
import android.icu.number.LocalizedNumberFormatter
import android.icu.number.Notation
import android.icu.number.NumberFormatter
import android.icu.number.Precision
import android.icu.number.Scale
import android.icu.text.ConstrainedFieldPosition
import android.icu.text.NumberFormat
import android.icu.util.Currency
import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import androidx.annotation.RequiresApi
import com.bakenative.NumberFields
import com.bakenative.NumberOptions
import com.bakenative.NumberParts
import java.math.RoundingMode

/**
 * API 31 to 36: every option is a setting of Android's own NumberFormatter. API 30 has that class too, but ICU 66
 * loses the percent sign of a compact number and shows "-0" for `signDisplay: 'exceptZero'`.
 */
@RequiresApi(31)
internal object Numbers31 {
    @JvmStatic
    fun formatter(options: NumberOptions, locale: ULocale, unitOf: (String) -> MeasureUnit): Any {
        var f = NumberFormatter.with().roundingMode(RoundingMode.HALF_UP).sign(sign(options)).notation(
            when (options.notation) {
                NumberOptions.Notation.STANDARD -> Notation.simple()
                NumberOptions.Notation.SCIENTIFIC -> Notation.scientific()
                NumberOptions.Notation.ENGINEERING -> Notation.engineering()
                NumberOptions.Notation.COMPACT_SHORT -> Notation.compactShort()
                NumberOptions.Notation.COMPACT_LONG -> Notation.compactLong()
            },
        ).unitWidth(
            when (options.width) {
                NumberOptions.Width.SHORT -> NumberFormatter.UnitWidth.SHORT
                NumberOptions.Width.NARROW -> NumberFormatter.UnitWidth.NARROW
                NumberOptions.Width.ISO_CODE -> NumberFormatter.UnitWidth.ISO_CODE
                NumberOptions.Width.FULL_NAME -> NumberFormatter.UnitWidth.FULL_NAME
            },
        )
        options.currency?.let { f = f.unit(Currency.getInstance(it)) }
        options.unit?.let { f = f.unit(unitOf(it)) }
        options.perUnit?.let { f = f.perUnit(unitOf(it)) }
        if (options.percent)
            f = f.unit(MeasureUnit.PERCENT).unitWidth(NumberFormatter.UnitWidth.NARROW).scale(Scale.powerOfTen(2))
        if (options.minimumDigits >= 0) f = f.precision(
            if (options.significant) Precision.minMaxSignificantDigits(options.minimumDigits, options.maximumDigits)
            else Precision.minMaxFraction(options.minimumDigits, options.maximumDigits),
        )
        if (options.minimumIntegerDigits > 1) f = f.integerWidth(IntegerWidth.zeroFillTo(options.minimumIntegerDigits))
        if (!options.grouping) f = f.grouping(NumberFormatter.GroupingStrategy.OFF)
        return f.locale(locale)
    }

    private fun sign(options: NumberOptions) = when (options.sign) {
        NumberOptions.Sign.AUTO ->
            if (options.accounting) NumberFormatter.SignDisplay.ACCOUNTING else NumberFormatter.SignDisplay.AUTO
        NumberOptions.Sign.NEVER -> NumberFormatter.SignDisplay.NEVER
        NumberOptions.Sign.ALWAYS ->
            if (options.accounting) NumberFormatter.SignDisplay.ACCOUNTING_ALWAYS else NumberFormatter.SignDisplay.ALWAYS
        NumberOptions.Sign.EXCEPT_ZERO ->
            if (options.accounting) NumberFormatter.SignDisplay.ACCOUNTING_EXCEPT_ZERO else NumberFormatter.SignDisplay.EXCEPT_ZERO
    }

    /** The number for [parts]. */
    @JvmStatic
    fun format(formatter: Any, x: Double): Any = (formatter as LocalizedNumberFormatter).format(x)

    /** The parts of [number], by the position of its fields: toCharacterIterator() would build maps and sets for each part. */
    @JvmStatic
    fun parts(number: Any, x: Double): NumberParts {
        val text = number.toString()
        val ranks = IntArray(text.length) { LITERAL }
        val position = ConstrainedFieldPosition()
        while ((number as FormattedNumber).nextPosition(position)) {
            val rank = when (val field = position.field) {
                NumberFormat.Field.COMPACT -> COMPACT
                NumberFormat.Field.MEASURE_UNIT -> UNIT
                else -> NumberFields.rank(field).let { if (it < 0) LITERAL else it }
            }
            for (i in position.start until position.limit) if (rank < ranks[i]) ranks[i] = rank
        }
        val out = NumberParts()
        var start = 0
        for (i in 1..text.length) {
            if (i < text.length && ranks[i] == ranks[start]) continue
            val type = when (val rank = ranks[start]) {
                COMPACT -> "compact"
                UNIT -> "unit"
                LITERAL -> "literal"
                else -> NumberFields.type(rank, x)
            }
            out.add(type, text.substring(start, i))
            start = i
        }
        return out
    }

    // After the fields of NumberFields, which are more specific.
    private const val COMPACT = 100
    private const val UNIT = 101
    private const val LITERAL = 102
}
