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
    internal val names: MutableMap<Int, (BigDecimal) -> String> = object : LinkedHashMap<Int, (BigDecimal) -> String>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, (BigDecimal) -> String>) = size > 8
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
        val value = number.shownValue()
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
        val fraction = maxOf(0, value.scale())
        val text = names.getOrPut(fraction) { name(fraction) }(value)
        val type = if (unit != null) "unit" else "currency"
        val out = NumberParts()
        // Arabic says "two days" in one word, which has no place for a sign either. Chromium shows the same.
        val digits = digitRange(text) ?: return out.apply { addTrimmed(type, text) }
        out.addTrimmed(type, text.substring(0, digits.first))
        out.addAll(number)
        out.addTrimmed(type, text.substring(digits.last + 1))
        return out
    }

    /** Writes a value with this many fraction digits and the unit or name. Its separators can be other ones than ours. */
    private fun name(fraction: Int): (BigDecimal) -> String {
        if (unit == null) {
            val f = NumberFormat.getInstance(locale, NumberFormat.PLURALCURRENCYSTYLE) as DecimalFormat
            f.currency = Currency.getInstance(o.currency)
            setFraction(f, fraction)
            return f::format
        }
        val width = when (o.width) {
            Width.NARROW -> MeasureFormat.FormatWidth.NARROW
            Width.FULL_NAME -> MeasureFormat.FormatWidth.WIDE
            else -> MeasureFormat.FormatWidth.SHORT
        }
        val f = MeasureFormat.getInstance(locale, width, decimal().also { setFraction(it, fraction) })
        return {
            val measure = Measure(it, unit)
            if (perUnit == null) f.formatMeasures(measure)
            else f.formatMeasurePerUnit(measure, perUnit, StringBuilder(), FieldPosition(0)).toString()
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
        if (checkNotNull(out.shownValue()) >= BigDecimal.TEN.pow(step)) {
            e += step
            out = decimal(v.scaleByPowerOfTen(-e))
        }
        out.exponent = e
        out.add("exponentSeparator", symbols.exponentSeparator)
        val digits = parts(exponent, e, e.toDouble())
        for (i in digits.types.indices) out.add(
            when (digits.types[i]) {
                "minusSign" -> "exponentMinusSign"
                "integer" -> "exponentInteger"
                else -> digits.types[i]
            },
            digits.texts[i],
        )
        return out
    }

    /** The digits of [v], which is not negative, without a notation. */
    private fun decimal(v: BigDecimal): NumberParts {
        val text = decimal.format(v)
        return NumberParts().apply { addDigits(text, checkNotNull(digitRange(text))) }
    }

    /**
     * The digits and separators in this [range] of [text]. Nothing else can stand between two digits, so this needs no
     * AttributedCharacterIterator, which makes 10,000 bytes of maps and sets for a number.
     */
    private fun NumberParts.addDigits(text: String, range: IntRange) {
        var type = "integer"
        var from = range.first
        for (i in range) {
            if (Character.isDigit(text.codePointAt(i)) || Character.isLowSurrogate(text[i])) continue
            add(type, text.substring(from, i))
            val point = text[i] == symbols.decimalSeparator
            if (point) type = "fraction"
            add(if (point) "decimal" else "group", text[i].toString())
            from = i + 1
        }
        add(type, text.substring(from, range.last + 1))
    }

    /** ICU has no public field for the word of a compact number here, so its digits are found in the text. */
    private fun compact(v: BigDecimal): NumberParts {
        val text = compact.format(halfUp(v))
        val out = NumberParts()
        val digits = digitRange(text) ?: return out.apply { addTrimmed("compact", text) }
        out.addTrimmed("compact", text.substring(0, digits.first))
        out.addDigits(text, digits)
        out.addTrimmed("compact", text.substring(digits.last + 1))
        // The plural form follows the whole value: "2 million days", not "two days".
        val shown = out.shownValue()
        if (shown != null && shown.signum() != 0) out.exponent = Math.round(Math.log10(v.toDouble() / shown.toDouble())).toInt()
        return out
    }

    /** Without digit options, a compact number ignores the rounding mode: 12.5 would be 12, not 13. */
    private fun halfUp(v: BigDecimal): BigDecimal {
        if (o.minimumDigits >= 0 || v.signum() == 0 || v.stripTrailingZeros().unscaledValue().toLong() % 5 != 0L) return v
        return v.round(MathContext(maxOf(2, wholeCompact.format(v).codePoints().filter(Character::isDigit).count().toInt()), RoundingMode.HALF_UP))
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
