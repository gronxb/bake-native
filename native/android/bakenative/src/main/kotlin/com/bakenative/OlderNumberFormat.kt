package com.bakenative

import android.icu.text.CompactDecimalFormat
import android.icu.text.DecimalFormat
import android.icu.text.DecimalFormatSymbols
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
import java.math.BigInteger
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
internal typealias NumberName = (Number, FieldPosition) -> CharSequence

/**
 * For API 28 to 30, and later for the few names of currencies that NumberFormatter cannot write. Android's older
 * formatters each know one option, such as the currency or the compact notation, and leave out the rest. So the formatter
 * of the style writes what stands around the number, once per sign, and the number in its notation is put in the place of
 * the digits. A number that one formatter can write whole is written by that one alone.
 *
 * The root's JavaScript thread and each worker's can share one of these. [format] takes the lock for the whole number, and
 * everything below that is made at its first use is made and read under it: never twice, never seen half made.
 */
internal class OlderNumberFormat(private val locale: ULocale, private val o: NumberOptions, unitOf: (String) -> MeasureUnit?) {
    /**
     * ICU 60 has no unit "percent", and ICU 66 leaves its short sign out. The percent format has the sign. Chromium writes
     * no more than it for "percent-per-second" either, except with the long name.
     */
    private val percentUnit: Boolean
    private val unit: MeasureUnit?
    private val perUnit: MeasureUnit?
    init {
        val found = o.unit?.let(unitOf)
        percentUnit = o.unit == "concentr-percent" && (o.width != Width.FULL_NAME || (found == null && o.perUnit == null))
        unit = if (percentUnit) null else o.unit?.let { known(it, found) }
        perUnit = if (percentUnit) null else o.perUnit?.let { known(it, unitOf(it)) }
    }

    /** A number without its unit would be a wrong number: ICU 60 has no petabyte. Hermes makes an error of it. */
    private fun known(id: String, unit: MeasureUnit?) = checkNotNull(unit) { "the ICU of this device has no unit $id" }

    /** The sign is a unit in Chromium when the number is compact. */
    private val percentType = if (percentUnit || (o.percent && o.compact)) "unit" else "percentSign"
    private val named = unit != null || (o.currency != null && o.width == Width.FULL_NAME)
    private val standard = o.notation == Notation.STANDARD
    private val plain = !named && !percentUnit && standard
    /** Nothing but the number and its sign: no currency, no percent sign. A unit or a name comes later. */
    private val bare = named || (o.currency == null && !o.percent && !percentUnit)

    // Each is made at its first use, since most numbers need one or two of them.
    private var style: DecimalFormat? = null
    private var plainStyle: DecimalFormat? = null
    private var plainPattern = ""
    /** Whether [plainStyle] has got the pattern of a sign in place of its own. */
    private var plainSigned = false
    private var decimal: DecimalFormat? = null
    private var exponent: DecimalFormat? = null
    private var compact: CompactDecimalFormat? = null
    private var whole: NumberName? = null
    private var measures: MeasureFormat? = null
    private var symbols: DecimalFormatSymbols? = null
    private var digits: Digits? = null
    private var money: MoneySeparators? = null
    private val around = arrayOfNulls<NumberParts>(3)
    /** By the count of whole digits of a number: how many digits its compact form shows, or 0 when no number asked yet. */
    private val compactDigits = ByteArray(if (o.compact) 17 else 0)
    /** Where ICU says the number is in a text. Its characters do not tell: a name can have digits, "Boliviano (1863–1963)". */
    private val integer by lazy(LazyThreadSafetyMode.NONE) { FieldPosition(NumberFormat.Field.INTEGER) }
    private val fraction by lazy(LazyThreadSafetyMode.NONE) { FieldPosition(NumberFormat.Field.FRACTION) }
    /** By the number of fraction digits. A small number with significant digits can have hundreds of them, so few are kept. */
    internal val names: MutableMap<Int, NumberName> by lazy(LazyThreadSafetyMode.NONE) {
        object : LinkedHashMap<Int, NumberName>(16, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Int, NumberName>) = size > 8
        }
    }

    /** One number at a time: threads share a kept formatter, and Android's older ones are documented as not safe for that. */
    @Synchronized
    fun format(x: Double): NumberParts {
        // One formatter knows all of these options.
        if (plain && o.sign == Sign.AUTO) return parts(style(), x, x)
        return (if (isQuick(x)) inOneCall(x) else null) ?: inPieces(x, isNegative(x))
    }

    /** The text of [format], without the work of cutting it where ICU gives it whole. */
    @Synchronized
    fun text(x: Double): String {
        if (plain && o.sign == Sign.AUTO) return style().format(x)
        if (isQuick(x)) {
            val value = shown(x)
            // Only the parts need the place of the digits.
            if (unit != null && perUnit == null) return measures().format(Measure(value, unit))
            val text = whole(value)
            if (unit != null || hasMoneySeparators(text, value)) return text
        }
        if (o.compact && bare && !named && o.sign == Sign.AUTO && !isNegative(x) && x.isFinite())
            return compactText(if (isWhole(x)) Math.abs(x).toLong() else BigDecimal.valueOf(x))
        return inPieces(x, isNegative(x)).texts.joinToString("")
    }

    private fun isNegative(x: Double) = x < 0 || (x == 0.0 && 1 / x < 0)

    /** Whether one call of ICU can write [x] with its unit or name. */
    private fun isQuick(x: Double) =
        named && standard && o.sign == Sign.AUTO && !isNegative(x) && x.isFinite() && !o.significant && o.minimumDigits >= 0

    /** [x] as ICU gets it: with the digits that are shown. */
    private fun shown(x: Double): Number = if (unit != null && isWhole(x) && o.minimumDigits == 0) x.toLong() else rounded(x)

    /** [value] with its unit or name, as one formatter writes it. */
    private fun whole(value: Number): String {
        val write = whole ?: (if (unit != null) unitName(measures()) else name(nameFormat().also(::setDigits).also { symbols = it.decimalFormatSymbols }))
            .also { whole = it }
        return write(integer) { write(value, it) }
    }

    /** Whether the number in [text], a [whole] one, has the separators of the rest of the amount's forms. */
    private fun hasMoneySeparators(text: String, value: Number): Boolean {
        for (i in integer.beginIndex until integer.endIndex)
            if (!isDigit(text, i) && text[i] != symbols().monetaryGroupingSeparator) return false
        return value !is BigDecimal || value.scale() <= 0 || integer.endIndex == 0 || text[integer.endIndex] == symbols().monetaryDecimalSeparator
    }

    /** Whether a digit is at [i], or the second half of one. */
    private fun isDigit(text: String, i: Int) = Character.isLowSurrogate(text[i]) || digitAt(text, i) >= 0

    /**
     * What the digit at [i] is worth, or -1. Java knows every locale's digits but those of `hanidec`. The locale's own are
     * asked only for what Java does not know: reading them makes a copy of all of ICU's symbols.
     */
    private fun digitAt(text: String, i: Int): Int {
        val c = text.codePointAt(i)
        val digit = Character.digit(c, 10)
        return if (digit >= 0) digit else digits().value(c)
    }

    /**
     * A number with its unit or name, as one formatter writes it, cut where ICU says the number is. Null for an amount
     * with other separators than the rest of its forms: the name of the euro in en-DK.
     */
    private fun inOneCall(x: Double): NumberParts? {
        val value = shown(x)
        val fractionDigits = if (value is BigDecimal) value.scale() else 0
        val text = whole(value)
        if (unit == null && !hasMoneySeparators(text, value)) return null
        val type = if (unit != null) "unit" else "currency"
        // Arabic says "two days" in one word.
        if (integer.endIndex == 0) return NumberParts().apply { addTrimmed(type, text) }
        var end = integer.endIndex
        if (fractionDigits > 0) {
            end++
            repeat(fractionDigits) { end += Character.charCount(text.codePointAt(end)) }
        }
        val out = NumberParts()
        out.addTrimmed(type, text.substring(0, integer.beginIndex))
        out.addDigits(text, integer.endIndex + 1, end)
        out.addTrimmed(type, text.substring(end))
        return out
    }

    /** [x] with the digits that are shown. The plural form follows them: 0.5 without a fraction is "1 day". */
    private fun rounded(x: Double): BigDecimal {
        if (isWhole(x)) return BigDecimal.valueOf(x.toLong()).setScale(o.minimumDigits)
        var v = BigDecimal.valueOf(x).setScale(o.maximumDigits, RoundingMode.HALF_UP)
        while (v.scale() > o.minimumDigits && v.unscaledValue().mod(BigInteger.TEN).signum() == 0) v = v.setScale(v.scale() - 1)
        return v
    }

    /** Where the number in a compact [text] ends: after the digits behind its decimal separator, or with the [integer]. */
    private fun fractionEnd(text: String): Int {
        var end = integer.endIndex
        if (end == text.length || text[end] != symbols().decimalSeparator) return end
        end++
        while (end < text.length && digits().value(text.codePointAt(end)) >= 0) end += Character.charCount(text.codePointAt(end))
        return if (end == integer.endIndex + 1) integer.endIndex else end
    }

    /** Each part of the number from the formatter that knows it. Every other way must give the same as this one. */
    internal fun inPieces(x: Double, negative: Boolean): NumberParts {
        val number = when {
            x.isNaN() -> NumberParts().apply { add("nan", symbols().naN) }
            x.isInfinite() -> NumberParts().apply { add("infinity", symbols().infinity) }
            else -> number(x)
        }
        val value = if (named || o.sign == Sign.EXCEPT_ZERO) number.shownValue(digits()) else null
        val sign = when (o.sign) {
            Sign.AUTO -> if (negative) MINUS else NO_SIGN
            Sign.NEVER -> NO_SIGN
            Sign.ALWAYS -> if (negative) MINUS else PLUS
            Sign.EXCEPT_ZERO -> if (x.isNaN() || value?.signum() == 0) NO_SIGN else if (negative) MINUS else PLUS
        }
        val out = if (bare && sign == NO_SIGN) number else NumberParts().apply {
            val around = around[sign] ?: around(sign).also { this@OlderNumberFormat.around[sign] = it }
            addAll(around, 0, around.firstDigits)
            addAll(number)
            addAll(around, around.lastDigits + 1)
        }
        // The sign stands at the number, inside the unit: "시속 -5킬로미터".
        return if (named) named(out, value?.scaleByPowerOfTen(number.exponent) ?: NO_VALUE) else out
    }

    /** What the style writes around a number with this sign. */
    private fun around(sign: Int): NumberParts {
        // Every locale of ICU puts the sign of a bare number first.
        if (bare) return NumberParts().apply {
            if (sign == MINUS) addTrimmed("minusSign", symbols().minusSignString) else addTrimmed("plusSign", symbols().plusSignString)
            add("integer", "1")
        }
        // Without the digit options: ICU cannot read back the pattern of some of them.
        val f = plainStyle()
        if (sign == NO_SIGN && !plainSigned) return unsigned(f)
        plainSigned = true
        if (plainPattern == "") plainPattern = f.toPattern()
        val symbols = f.decimalFormatSymbols
        f.applyPattern(signed(plainPattern, sign))
        f.decimalFormatSymbols = symbols
        return parts(f, 1.0, if (sign == MINUS) -1.0 else 1.0)
    }

    /** What [f] writes around 1, without a sign: the currency or the percent sign, and nothing else but spaces and marks. */
    internal fun unsigned(f: DecimalFormat): NumberParts {
        val place = FieldPosition(NumberFormat.Field.INTEGER)
        return unsigned(f, write(place) { f.format(1L, StringBuffer(), it) }, place)
    }

    /** What stands around the number in [text], which [f] wrote with its integer at [place]. */
    private fun unsigned(f: DecimalFormat, text: String, place: FieldPosition): NumberParts {
        var end = place.endIndex
        val fractionDigits = f.minimumFractionDigits
        if (fractionDigits > 0) end++
        repeat(fractionDigits) { end += Character.charCount(text.codePointAt(end)) }
        val type = if (o.currency != null) "currency" else percentType
        val out = NumberParts()
        out.addTrimmed(type, text.substring(0, place.beginIndex))
        out.add("integer", "1")
        out.addTrimmed(type, text.substring(end))
        // The sign of the escudo is a space of no width in kea: only ICU's own parts tell that from a space.
        return if (type in out.types) out else parts(f, 1L, 1.0)
    }

    /** [number] inside the unit or the currency's name, in the plural form of [value]. */
    private fun named(number: NumberParts, value: BigDecimal): NumberParts {
        val fractionDigits = maxOf(0, value.scale())
        val name = names.getOrPut(fractionDigits) { name(nameFormat().also { setFraction(it, fractionDigits) }) }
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

    /** Writes a value with the unit or name, and its digits as [f], a [nameFormat], does. */
    private fun name(f: DecimalFormat): NumberName {
        if (unit == null) return { v, place ->
            // From its third number on, a formatter of API 28 and 29 finds the plural form without the zeros at the end:
            // "1.00 US dollar". Setting an option starts its count again.
            if (v is BigDecimal && v.scale() > 0 && v.unscaledValue().mod(BigInteger.TEN).signum() == 0) f.minimumFractionDigits = v.scale()
            f.format(v, StringBuffer(), place)
        }
        return unitName(measures(f))
    }

    private fun unitName(measures: MeasureFormat): NumberName = { v, place ->
        val measure = Measure(v, unit)
        if (perUnit == null) measures.formatMeasures(StringBuilder(), place, measure)
        else measures.formatMeasurePerUnit(measure, perUnit, StringBuilder(), place)
    }

    /** What writes a number of the [style] with its unit. */
    private fun measures() = measures ?: measures(style()).also { measures = it }

    private fun measures(f: DecimalFormat): MeasureFormat = MeasureFormat.getInstance(locale, when (o.width) {
        Width.NARROW -> MeasureFormat.FormatWidth.NARROW
        Width.FULL_NAME -> MeasureFormat.FormatWidth.WIDE
        else -> MeasureFormat.FormatWidth.SHORT
    }, f)

    /** The digits of [x] in the notation, without a sign. */
    private fun number(x: Double): NumberParts {
        val out = if (o.compact && !o.percent && isWhole(x)) compact(Math.abs(x).toLong()) else {
            var v = BigDecimal.valueOf(Math.abs(x))
            if (o.percent) v = v.movePointRight(2)
            if (v.signum() == 0) v = BigDecimal.ZERO
            when (o.notation) {
                Notation.STANDARD -> decimal(v)
                Notation.SCIENTIFIC -> power(v, 1)
                Notation.ENGINEERING -> power(v, 3)
                else -> compact(v)
            }
        }
        if (o.currency != null) for (i in out.types.indices) when (out.types[i]) {
            "group" -> money().group?.let { out.texts[i] = it }
            "decimal" -> money().decimal?.let { out.texts[i] = it }
        }
        return out
    }

    /** [v] as a number below 10^[step] and an exponent that is a multiple of [step]. */
    private fun power(v: BigDecimal, step: Int): NumberParts {
        var e = if (v.signum() == 0) 0 else Math.floorDiv(v.precision() - v.scale() - 1, step) * step
        var out = decimal(v.scaleByPowerOfTen(-e))
        // 9.9996 rounds to 10.
        if (checkNotNull(out.shownValue(digits())) >= BigDecimal.TEN.pow(step)) {
            e += step
            out = decimal(v.scaleByPowerOfTen(-e))
        }
        out.exponent = e
        out.add("exponentSeparator", symbols().exponentSeparator)
        val power = parts(exponent(), e, e.toDouble())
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
        val text = write(integer) { decimal().format(v, StringBuffer(), it) }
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
            if (digits().value(text.codePointAt(i)) >= 0 || Character.isLowSurrogate(text[i])) continue
            add("integer", text.substring(from, i))
            add("group", text[i].toString())
            from = i + 1
        }
        add("integer", text.substring(from, integer.endIndex))
        if (fractionEnd <= integer.endIndex) return
        add("decimal", text.substring(integer.endIndex, fractionStart))
        add("fraction", text.substring(fractionStart, fractionEnd))
    }

    /**
     * [v], a Long or a BigDecimal that is not negative. ICU has no public field for the word of a compact number here: it
     * is what stands around the number.
     */
    private fun compact(v: Number): NumberParts {
        val text = compactText(v)
        val out = NumberParts()
        if (integer.endIndex == 0) return out.apply { addTrimmed("compact", text) }
        val end = fractionEnd(text)
        out.addTrimmed("compact", text.substring(0, integer.beginIndex))
        out.addDigits(text, integer.endIndex + 1, end)
        out.addTrimmed("compact", text.substring(end))
        if (!named) return out
        // The plural form follows the whole value: "2 million days", not "two days".
        val shown = out.shownValue(digits())
        if (shown != null && shown.signum() != 0) out.exponent = Math.round(Math.log10(v.toDouble() / shown.toDouble())).toInt()
        return out
    }

    /** The text of [compact], with its whole digits at [integer]. */
    private fun compactText(v: Number): String {
        val size = if (v is Long) digitCount(v) else (v as BigDecimal).run { precision() - scale() }
        if (o.minimumDigits < 0) return roundedCompact(v, size)
        val text = writeCompact(v)
        // Galician has a word for 999 million and none for 1000. Android 9 rounds 999.5 million up to the second and keeps
        // the word of the first: "999.500.000 mill.". With a word, a right text never has as many digits as the number.
        return if (size > 6 && integer.endIndex - integer.beginIndex >= size && compactDigits(text) == size && hasWord(text)) writeCompact(BigDecimal.ONE.scaleByPowerOfTen(size))
        else text
    }

    private fun writeCompact(v: Number) = write(integer) { compact().format(v, StringBuffer(), it) }

    /**
     * [v] with two digits, or with all whole digits that stand before its word. ICU does the same, but without digit options
     * it rounds a tie to the even digit, 12.5 to 12. So it gets the rounded number. How many digits stand before the word
     * depends only on the [size] of the number, its count of whole digits: read once from a text, then kept.
     */
    private fun roundedCompact(v: Number, size: Int): String {
        var digits = if (size in compactDigits.indices) compactDigits[size].toInt() else 0
        if (digits > 0) return writeCompact(round(v, size, digits))
        var shown = round(v, size, 2)
        // 996 thousand is a million with two digits: the size is another one.
        val first = if (shown.toDouble() < Math.pow(10.0, size.toDouble())) shown else BigDecimal.ONE.scaleByPowerOfTen(size - 1)
        val text = writeCompact(first)
        digits = compactDigits(text)
        if (size in compactDigits.indices) compactDigits[size] = digits.toByte()
        shown = round(v, size, digits)
        return if (shown == first) text else writeCompact(shown)
    }

    /** [v], of this [size], with so many digits. */
    private fun round(v: Number, size: Int, digits: Int): Number {
        if (v !is Long) return (v as BigDecimal).round(MathContext(digits, RoundingMode.HALF_UP))
        var unit = 1L
        for (i in digits until size) unit *= 10
        return if (unit == 1L) v else (v + unit / 2) / unit * unit
    }

    /** Whether a letter stands before or after the [integer] of [text]. */
    private fun hasWord(text: String) = text.indices.any { (it < integer.beginIndex || it >= integer.endIndex) && Character.isLetter(text[it]) }

    /** A compact number shows two digits, or all whole digits that stand before its word: here in [text], at [integer]. */
    private fun compactDigits(text: String): Int {
        var count = 0
        for (i in integer.beginIndex until integer.endIndex) {
            val digit = digitAt(text, i)
            // The option for the least whole digits puts zeros in front.
            if (digit > 0 || (digit == 0 && count > 0)) count++
        }
        return maxOf(2, count)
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

    private fun numberFormat() = NumberFormat.getInstance(locale, NumberFormat.NUMBERSTYLE) as DecimalFormat

    /** The formatter that knows the style, the digits and the default sign. A unit or a name is written by [name]. */
    private fun style() = style ?: newStyle().also(::setDigits).also { style = it }

    /** The style without the digit options, for what stands around the number. */
    private fun plainStyle() = plainStyle ?: newStyle().also { plainStyle = it }

    private fun decimal() = if (bare) style() else decimal ?: numberFormat().also(::setDigits).also { decimal = it }

    private fun exponent() = exponent ?: numberFormat().apply { isGroupingUsed = false }.also { exponent = it }

    private fun compact() =
        compact ?: CompactDecimalFormat.getInstance(locale, compactStyle()).also(::setDigits).also { compact = it }

    /** The formatter of the digits beside a unit, or of an amount with its name. */
    private fun nameFormat() =
        if (unit != null) numberFormat()
        else (NumberFormat.getInstance(locale, NumberFormat.PLURALCURRENCYSTYLE) as DecimalFormat).apply { currency = Currency.getInstance(o.currency) }

    private fun symbols() =
        symbols ?: (if (o.compact) compact() else if (bare) style() else plainStyle()).decimalFormatSymbols.also { symbols = it }

    private fun digits() = digits ?: Digits(symbols().digitStrings).also { digits = it }

    /** Money can have separators of its own: "1.234,50 €" and "1 234,50" in de-AT. Every form of an amount has them. */
    private class MoneySeparators(val group: String?, val decimal: String?)

    /** From a text: the symbols of API 29 and 30 leave out the "$" in "20$00", which only one currency has in its locale. */
    private fun money(): MoneySeparators = money ?: run {
        // Any other width or the accounting form has a formatter that does not know them.
        val f = if (!named && o.width == Width.SHORT && !o.accounting) plainStyle()
            else (NumberFormat.getInstance(locale, NumberFormat.CURRENCYSTYLE) as DecimalFormat).apply { currency = Currency.getInstance(o.currency) }
        f.minimumFractionDigits = 1
        val place = FieldPosition(NumberFormat.Field.INTEGER)
        val text = write(place) { f.format(1234567.5, StringBuffer(), it) }
        // The same text tells what stands around an amount without a sign.
        if (f === plainStyle && !plainSigned && around[NO_SIGN] == null) around[NO_SIGN] = unsigned(f, text, place)
        val group = (place.beginIndex until place.endIndex).firstOrNull { digits().value(text.codePointAt(it)) < 0 && !Character.isLowSurrogate(text[it]) }
        MoneySeparators(group?.let { text[it].toString() }, text[place.endIndex].toString()).also { money = it }
    }

    private fun newStyle(): DecimalFormat {
        val code = if (named) null else o.currency
        val f = when {
            // A compact amount has no accounting form in ICU 61 and later: "-$12M".
            code != null -> NumberFormat.getInstance(
                locale,
                if (o.accounting && !o.compact) NumberFormat.ACCOUNTINGCURRENCYSTYLE else NumberFormat.CURRENCYSTYLE,
            ) as DecimalFormat
            o.percent || percentUnit -> NumberFormat.getPercentInstance(locale) as DecimalFormat
            else -> numberFormat()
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
        // Each option that is set makes ICU build the formatter anew, also one that it has already.
        if (o.minimumIntegerDigits != 1) f.minimumIntegerDigits = o.minimumIntegerDigits
        if (!o.grouping) f.isGroupingUsed = false
        if (o.minimumDigits < 0) return
        if (o.significant) {
            f.setSignificantDigitsUsed(true)
            f.maximumSignificantDigits = o.maximumDigits
            f.minimumSignificantDigits = o.minimumDigits
        } else {
            // An amount without one of the two is rounded by ICU's rule for the currency: a tie to the even digit.
            if (o.currency != null || f.maximumFractionDigits != o.maximumDigits) f.maximumFractionDigits = o.maximumDigits
            if (f.minimumFractionDigits != o.minimumDigits) f.minimumFractionDigits = o.minimumDigits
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

        /** Most numbers are whole and below 10^15. They need no BigDecimal, which Android makes from the text of a Double. */
        private fun isWhole(x: Double) = x == Math.rint(x) && Math.abs(x) < 1e15

        private fun digitCount(v: Long): Int {
            var count = 1
            var rest = v / 10
            while (rest > 0) {
                count++
                rest /= 10
            }
            return count
        }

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
