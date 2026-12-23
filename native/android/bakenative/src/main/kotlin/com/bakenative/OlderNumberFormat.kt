package com.bakenative

import android.icu.text.CompactDecimalFormat
import android.icu.text.DecimalFormat
import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.util.Currency
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import com.bakenative.NumberOptions.Notation
import com.bakenative.NumberOptions.Sign
import com.bakenative.NumberOptions.Width
import java.math.BigDecimal
import java.math.MathContext
import java.math.RoundingMode
import java.text.CharacterIterator
import java.text.FieldPosition

/**
 * What [format] gives, or null when ICU cannot write the name of this currency and OlderNumberFormat must. From API 31 on,
 * Android's NumberFormatter throws an AssertionError for it when the locale has a pattern of its own for that currency
 * (ICU-22619): every one in tr-TR, the euro in en-CH. No public API tells which. Every other error goes on, so nothing but
 * the call of the formatter belongs in [format]: a wrong option fails before it.
 */
internal inline fun <T : Any> textUnlessIcuCannotName(skeleton: String, format: () -> T): T? =
    try {
        format()
    } catch (e: AssertionError) {
        if (!skeleton.startsWith("currency/") || "unit-width-full-name" !in skeleton) throw e
        null
    }

/** Writes a value with its unit or name, and puts the place of the asked field into the position. */
internal typealias NumberName = (BigDecimal, FieldPosition) -> CharSequence

/**
 * For API 28 to 30, and later for the few names of currencies that NumberFormatter cannot write. Android's older
 * formatters each know one option, such as the currency or the compact notation, and leave out the rest. So the formatter
 * of the style writes what stands around the number, once per sign, and the number in its notation is put in the place of
 * the digits.
 */
internal class OlderNumberFormat(private val locale: ULocale, private val o: NumberOptions, unitOf: (String) -> MeasureUnit?) {
    private val perUnit = o.perUnit?.let(unitOf)
    /** ICU 60 has no unit "percent", and ICU 66 leaves its short sign out. The percent format has the sign. */
    private val percentUnit: Boolean
    private val unit: MeasureUnit?
    init {
        val found = o.unit?.let(unitOf)
        percentUnit = o.unit == "concentr-percent" && perUnit == null && (found == null || o.width != Width.FULL_NAME)
        unit = if (percentUnit) null else found
    }
    /** The sign is a unit in Chromium when the number is compact. */
    private val percentType = if (percentUnit || (o.percent && o.compact)) "unit" else "percentSign"
    private val named = unit != null || (o.currency != null && o.width == Width.FULL_NAME)
    private val plain = !named && !percentUnit && o.notation == Notation.STANDARD
    private val style = style().also(::setDigits)
    private val symbols = style.decimalFormatSymbols
    private val digits = Digits(symbols.digitStrings)
    /** Where ICU says the number is in a text. Its characters do not tell: a name can have digits, "Boliviano (1863–1963)". */
    private val integer = FieldPosition(NumberFormat.Field.INTEGER)
    private val fraction = FieldPosition(NumberFormat.Field.FRACTION)
    private val decimal by lazy { if (named || (o.currency == null && !o.percent && !percentUnit)) style else decimal().also(::setDigits) }
    private val exponent by lazy { decimal().apply { isGroupingUsed = false } }
    private val compact by lazy { CompactDecimalFormat.getInstance(locale, compactStyle()).also(::setDigits) }
    /** For [halfUp]: the whole digits that a compact number has. */
    private val wholeCompact by lazy {
        CompactDecimalFormat.getInstance(locale, compactStyle()).apply {
            maximumFractionDigits = 0
            roundingMode = BigDecimal.ROUND_DOWN
        }
    }
    /** Money can have separators of its own: "1.234,50 €" and "1 234,50" in de-AT. Every form of an amount has them. */
    private val moneySeparators: Map<String, String> by lazy {
        val f = NumberFormat.getInstance(locale, NumberFormat.CURRENCYSTYLE)
        f.currency = Currency.getInstance(o.currency)
        f.minimumFractionDigits = 1
        val parts = parts(f, 1234567.5, 1.0)
        parts.types.zip(parts.texts).filter { it.first == "group" || it.first == "decimal" }.toMap()
    }
    private val around = arrayOfNulls<NumberParts>(3)
    /** By the number of fraction digits. A small number with significant digits can have hundreds of them, so few are kept. */
    internal val names: MutableMap<Int, NumberName> = object : LinkedHashMap<Int, NumberName>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, NumberName>) = size > 8
    }

    /** One number at a time: threads share a kept formatter, and Android's older ones are documented as not safe for that. */
    @Synchronized
    fun format(x: Double): NumberParts {
        // One formatter knows all of these options.
        if (plain && o.sign == Sign.AUTO) return parts(style, x, x)
        val number = when {
            x.isNaN() -> NumberParts().apply { add("nan", symbols.naN) }
            x.isInfinite() -> NumberParts().apply { add("infinity", symbols.infinity) }
            else -> number(x)
        }
        val value = number.shownValue(digits)
        val negative = x < 0 || (x == 0.0 && 1 / x < 0)
        val sign = when (o.sign) {
            Sign.AUTO -> if (negative) MINUS else NO_SIGN
            Sign.NEVER -> NO_SIGN
            Sign.ALWAYS -> if (negative) MINUS else PLUS
            Sign.EXCEPT_ZERO -> if (x.isNaN() || value?.signum() == 0) NO_SIGN else if (negative) MINUS else PLUS
        }
        val around = around[sign] ?: around(sign).also { this.around[sign] = it }
        val out = NumberParts()
        out.addAll(around, 0, around.firstDigits)
        out.addAll(number)
        out.addAll(around, around.lastDigits + 1)
        // The sign stands at the number, inside the unit: "시속 -5킬로미터".
        return if (named) named(out, value?.scaleByPowerOfTen(number.exponent) ?: NO_VALUE) else out
    }

    /** What the style writes around a number with this sign. */
    private fun around(sign: Int): NumberParts {
        // Without the digit options: ICU cannot read back the pattern of some of them.
        val f = style()
        val symbols = f.decimalFormatSymbols
        f.applyPattern(signed(f.toPattern(), sign))
        f.decimalFormatSymbols = symbols
        return parts(f, 1.0, if (sign == MINUS) -1.0 else 1.0)
    }

    /** [number] inside the unit or the currency's name, in the plural form of [value]. */
    private fun named(number: NumberParts, value: BigDecimal): NumberParts {
        val fractionDigits = maxOf(0, value.scale())
        val name = names.getOrPut(fractionDigits) { name(fractionDigits) }
        val text = write(integer) { name(value, it) }
        val type = if (unit != null) "unit" else "currency"
        val out = NumberParts()
        // Arabic says "two days" in one word, which has no place for a sign either. Chromium shows the same.
        if (integer.endIndex == 0) return out.apply { addTrimmed(type, text) }
        out.addTrimmed(type, text.substring(0, integer.beginIndex))
        out.addAll(number)
        var end = integer.endIndex
        if (fractionDigits > 0) {
            write(fraction) { name(value, it) }
            check(fraction.endIndex > end) { "no place of the fraction" }
            end = fraction.endIndex
        }
        out.addTrimmed(type, text.substring(end))
        return out
    }

    /** The text of [format], which puts the place of its field into [position]: 0 to 0 when the text does not have it. */
    private inline fun write(position: FieldPosition, format: (FieldPosition) -> CharSequence): String {
        position.beginIndex = 0
        position.endIndex = 0
        return format(position).toString()
    }

    /** Writes a value with this many fraction digits and the unit or name. Its separators can be other ones than ours. */
    private fun name(fraction: Int): NumberName {
        if (unit == null) {
            val f = NumberFormat.getInstance(locale, NumberFormat.PLURALCURRENCYSTYLE) as DecimalFormat
            f.currency = Currency.getInstance(o.currency)
            setFraction(f, fraction)
            return { v, place -> f.format(v, StringBuffer(), place) }
        }
        val width = when (o.width) {
            Width.NARROW -> MeasureFormat.FormatWidth.NARROW
            Width.FULL_NAME -> MeasureFormat.FormatWidth.WIDE
            else -> MeasureFormat.FormatWidth.SHORT
        }
        val f = MeasureFormat.getInstance(locale, width, decimal().also { setFraction(it, fraction) })
        return { v, place ->
            val measure = Measure(v, unit)
            if (perUnit == null) f.formatMeasures(StringBuilder(), place, measure)
            else f.formatMeasurePerUnit(measure, perUnit, StringBuilder(), place)
        }
    }

    /** The digits of [x] in the notation, without a sign. */
    private fun number(x: Double): NumberParts {
        var v = BigDecimal.valueOf(Math.abs(x))
        if (o.percent) v = v.movePointRight(2)
        if (v.signum() == 0) v = BigDecimal.ZERO
        val out = when (o.notation) {
            Notation.STANDARD -> decimal(v)
            Notation.SCIENTIFIC -> power(v, 1)
            Notation.ENGINEERING -> power(v, 3)
            else -> compact(v)
        }
        // An amount without a separator does not need their formatter.
        if (o.currency != null) for (i in out.types.indices) {
            if (out.types[i] == "group" || out.types[i] == "decimal") moneySeparators[out.types[i]]?.let { out.texts[i] = it }
        }
        return out
    }

    /** [v] as a number below 10^[step] and an exponent that is a multiple of [step]. */
    private fun power(v: BigDecimal, step: Int): NumberParts {
        var e = if (v.signum() == 0) 0 else Math.floorDiv(v.precision() - v.scale() - 1, step) * step
        var out = decimal(v.scaleByPowerOfTen(-e))
        // 9.9996 rounds to 10.
        if (checkNotNull(out.shownValue(digits)) >= BigDecimal.TEN.pow(step)) {
            e += step
            out = decimal(v.scaleByPowerOfTen(-e))
        }
        out.exponent = e
        out.add("exponentSeparator", symbols.exponentSeparator)
        val power = parts(exponent, e, e.toDouble())
        for (i in power.types.indices) out.add(
            when (power.types[i]) {
                "minusSign" -> "exponentMinusSign"
                "integer" -> "exponentInteger"
                else -> power.types[i]
            },
            power.texts[i],
        )
        return out
    }

    /** The digits of [v], which is not negative, without a notation. */
    private fun decimal(v: BigDecimal): NumberParts {
        val text = write(integer) { decimal.format(v, StringBuffer(), it) }
        // Nothing but the number: what follows the integer is one decimal sign and the fraction.
        return NumberParts().apply { addDigits(text, integer.endIndex + 1, text.length) }
    }

    /**
     * The [integer] of [text] with its separators, and the fraction in this range if there is one. An
     * AttributedCharacterIterator tells the same, with 10,000 bytes of maps and sets for a number.
     */
    private fun NumberParts.addDigits(text: String, fractionStart: Int, fractionEnd: Int) {
        var from = integer.beginIndex
        for (i in integer.beginIndex until integer.endIndex) {
            if (digits.value(text.codePointAt(i)) >= 0 || Character.isLowSurrogate(text[i])) continue
            add("integer", text.substring(from, i))
            add("group", text[i].toString())
            from = i + 1
        }
        add("integer", text.substring(from, integer.endIndex))
        if (fractionEnd <= integer.endIndex) return
        add("decimal", text.substring(integer.endIndex, fractionStart))
        add("fraction", text.substring(fractionStart, fractionEnd))
    }

    /** ICU has no public field for the word of a compact number here: it is what stands around the number. */
    private fun compact(v: BigDecimal): NumberParts {
        val rounded = halfUp(v)
        val text = write(integer) { compact.format(rounded, StringBuffer(), it) }
        val out = NumberParts()
        if (integer.endIndex == 0) return out.apply { addTrimmed("compact", text) }
        var end = integer.endIndex
        if (end < text.length && text[end] == symbols.decimalSeparator) {
            write(fraction) { compact.format(rounded, StringBuffer(), it) }
            end = maxOf(end, fraction.endIndex)
        }
        out.addTrimmed("compact", text.substring(0, integer.beginIndex))
        out.addDigits(text, fraction.beginIndex, end)
        out.addTrimmed("compact", text.substring(end))
        // The plural form follows the whole value: "2 million days", not "two days".
        val shown = out.shownValue(digits)
        if (shown != null && shown.signum() != 0) out.exponent = Math.round(Math.log10(v.toDouble() / shown.toDouble())).toInt()
        return out
    }

    /** Without digit options, a compact number ignores the rounding mode: 12.5 would be 12, not 13. */
    private fun halfUp(v: BigDecimal): BigDecimal {
        if (o.minimumDigits >= 0 || v.signum() == 0 || v.stripTrailingZeros().unscaledValue().toLong() % 5 != 0L) return v
        val text = write(integer) { wholeCompact.format(v, StringBuffer(), it) }
        val shown = text.substring(integer.beginIndex, integer.endIndex).codePoints().filter { digits.value(it) >= 0 }.count().toInt()
        return v.round(MathContext(maxOf(2, shown), RoundingMode.HALF_UP))
    }

    private fun parts(format: NumberFormat, value: Any, x: Double): NumberParts {
        val out = NumberParts()
        val it = format.formatToCharacterIterator(value)
        val text = StringBuilder()
        var c = it.first()
        while (c != CharacterIterator.DONE) {
            val limit = it.runLimit
            val type = NumberFields.type(it.attributes.keys, x)
            text.setLength(0)
            while (it.index < limit) {
                text.append(c)
                c = it.next()
            }
            // A sign can have a direction mark beside it.
            if (type.endsWith("Sign")) out.addTrimmed(if (type == "percentSign") percentType else type, text.toString())
            else out.add(type, text.toString())
        }
        return out
    }

    // ---- The formatters

    private fun decimal() = NumberFormat.getInstance(locale, NumberFormat.NUMBERSTYLE) as DecimalFormat

    /** The formatter that knows the style and the default sign. A unit or a name is written by [name]. */
    private fun style(): DecimalFormat {
        val code = if (named) null else o.currency
        val f = when {
            // A compact amount has no accounting form in ICU 61 and later: "-$12M".
            code != null -> NumberFormat.getInstance(
                locale,
                if (o.accounting && !o.compact) NumberFormat.ACCOUNTINGCURRENCYSTYLE else NumberFormat.CURRENCYSTYLE,
            ) as DecimalFormat
            o.percent || percentUnit -> NumberFormat.getPercentInstance(locale) as DecimalFormat
            else -> decimal()
        }
        if (code != null) {
            val currency = Currency.getInstance(code)
            f.currency = currency
            if (o.width != Width.SHORT) f.decimalFormatSymbols = f.decimalFormatSymbols.also {
                it.currency = currency
                it.currencySymbol =
                    if (o.width == Width.ISO_CODE) code else currency.getName(locale, NARROW_SYMBOL_NAME, BooleanArray(1))
            }
        }
        return f
    }

    private fun setDigits(f: DecimalFormat) {
        f.roundingMode = BigDecimal.ROUND_HALF_UP
        f.minimumIntegerDigits = o.minimumIntegerDigits
        if (!o.grouping) f.isGroupingUsed = false
        if (o.minimumDigits < 0) return
        if (o.significant) {
            f.setSignificantDigitsUsed(true)
            f.maximumSignificantDigits = o.maximumDigits
            f.minimumSignificantDigits = o.minimumDigits
        } else {
            f.maximumFractionDigits = o.maximumDigits
            f.minimumFractionDigits = o.minimumDigits
        }
    }

    private fun setFraction(f: DecimalFormat, digits: Int) {
        f.maximumFractionDigits = digits
        f.minimumFractionDigits = digits
    }

    private fun compactStyle() =
        // A long compact amount is a short one in ICU 61 and later: "$12M", not "$12 million".
        if (o.notation == Notation.COMPACT_LONG && (o.currency == null || named)) CompactDecimalFormat.CompactStyle.LONG
        else CompactDecimalFormat.CompactStyle.SHORT

    internal companion object {
        const val NO_SIGN = 0
        const val MINUS = 1
        const val PLUS = 2

        /** Infinity takes the plural form "other". */
        private val NO_VALUE = BigDecimal("100.5")

        /** Currency.NARROW_SYMBOL_NAME, a public constant from API 30; getName already takes its value in ICU 60. */
        private const val NARROW_SYMBOL_NAME = 3

        /** A locale's `positive;negative` number pattern as the one pattern for this sign. */
        fun signed(pattern: String, sign: Int): String {
            val positive = pattern.substringBefore(';')
            val negative = pattern.substringAfter(';', "-$positive")
            return when {
                sign == NO_SIGN -> positive
                sign == MINUS -> negative
                '-' in negative -> negative.replace('-', '+')
                else -> "+$positive"
            }
        }
    }
}
