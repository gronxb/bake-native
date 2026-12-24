package com.bakenative

import android.icu.text.CompactDecimalFormat
import android.icu.text.DecimalFormat
import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.text.PluralRules
import android.icu.util.Currency
import android.icu.util.CurrencyAmount
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.FieldPosition

/**
 * Scratch, not for `main`: the fastest right way we know to three answers of `Intl.NumberFormat` on Android 9, with
 * nothing but `android.icu`. It is the baseline for the time of the real code, which it shares nothing with.
 *
 * The message in and out, the map and its lock are as in [BakeNativeIntl], so a difference in time is in the formatting.
 */
internal object IntlReference {
    /** One way to answer. A formatter is made once for its locale and options, then kept. */
    enum class Way(val case: String, val make: (ULocale, Options) -> Formatter) {
        UNIT_ONE_CALL("unit", ::UnitWithOneCall),
        UNIT_NO_CALL("unit", ::UnitWithoutACall),
        COMPACT("KRW compact", ::CompactCurrency),
        COMPACT_NO_LOOKUP("KRW compact", ::CompactWithoutLookup),
        COMPACT_TIES("compact ties", ::CompactNumber),
    }

    /** The option text of a request, split at spaces. A token that no way here uses is an error. */
    class Options(text: String) {
        var unit: MeasureUnit? = null
        var currency = ""
        var fractionDigits = -1
        var compact = false
        var halfUp = false

        init {
            for (token in text.split(' ')) when {
                token == "rounding-mode-half-up" -> halfUp = true
                token == "compact-short" -> compact = true
                token.startsWith("currency/") -> currency = token.substring("currency/".length)
                token == "measure-unit/length-kilometer" -> unit = MeasureUnit.KILOMETER
                token == "unit-width-short" -> {}
                token.startsWith(".#") -> fractionDigits = token.length - 1
                else -> error("Not in this reference: $token")
            }
            require(halfUp && (unit != null) != compact)
        }
    }

    abstract class Formatter {
        abstract fun format(x: Double, out: Answer)
    }

    // ---- Messages, as in BakeNativeIntl

    private class Request(bytes: ByteArray) {
        private val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        fun str(): String {
            val n = buf.int
            val s = String(buf.array(), buf.position(), n, Charsets.UTF_8)
            buf.position(buf.position() + n)
            return s
        }
        fun num(): Double = buf.double
    }

    class Answer {
        private val out = ByteArrayOutputStream()
        private val word = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
        private fun str(s: String): Answer {
            val b = s.toByteArray(Charsets.UTF_8)
            word.clear()
            word.putInt(b.size)
            out.write(word.array(), 0, 4)
            out.write(b)
            return this
        }
        fun part(type: String, value: String): Answer = str(type).str(value)
        fun bytes(): ByteArray = out.toByteArray()
    }

    private val formatters = object : LinkedHashMap<String, Formatter>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Formatter>) = size > 32
    }

    fun clear() = synchronized(formatters) { formatters.clear() }

    fun numberFormat(way: Way, request: ByteArray): ByteArray? = try {
        val r = Request(request)
        val tag = r.str()
        val options = r.str()
        val x = r.num()
        val out = Answer()
        synchronized(formatters) {
            formatters.getOrPut("$tag\u0000$options") { way.make(ULocale.forLanguageTag(tag), Options(options)) }.format(x, out)
        }
        out.bytes()
    } catch (e: Exception) { null }

    // ---- Unit

    /** The text around the number is the same for every number of a language with one plural form, such as Korean. */
    private open class UnitWithOneCall(locale: ULocale, options: Options) : Formatter() {
        protected val number = (NumberFormat.getInstance(locale) as DecimalFormat).apply {
            maximumFractionDigits = options.fractionDigits
            setRoundingMode(HALF_UP)
        }
        private val before: String
        private val after: String

        init {
            require(PluralRules.forLocale(locale).keywords.size == 1) { "The unit depends on the number" }
            val one = MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT, number).formatMeasures(Measure(1, options.unit))
            before = one.substring(0, one.indexOfFirst(Char::isDigit))
            after = one.substring(one.indexOfLast(Char::isDigit) + 1)
        }

        override fun format(x: Double, out: Answer) {
            require(x > -TOO_LONG && x < TOO_LONG) { "Android 9 writes a wrong text for 16 digits" }
            around(before, out)
            val text = StringBuffer()
            val fraction = FieldPosition(NumberFormat.FRACTION_FIELD)
            number.format(x, text, fraction)
            val first = firstDigit(text)
            if (first > 0) out.part("minusSign", text.substring(0, first))
            digits(text, first, text.length, fraction.beginIndex, out)
            around(after, out)
        }

        protected fun around(text: String, out: Answer) = affix(text, "unit", "", out)
        protected fun before(out: Answer) = around(before, out)
        protected fun after(out: Answer) = around(after, out)
    }

    /** Writes a whole number itself, with the signs that ICU gave once. Any other number takes the one ICU call. */
    private class UnitWithoutACall(locale: ULocale, options: Options) : UnitWithOneCall(locale, options) {
        private val zero = number.decimalFormatSymbols.zeroDigit
        private val group = number.decimalFormatSymbols.groupingSeparator.toString()
        private val inThrees = number.isGroupingUsed && number.groupingSize == 3 &&
            number.secondaryGroupingSize.let { it == 0 || it == 3 } && number.format(1000L).length == 5
        private val buffer = CharArray(16)

        override fun format(x: Double, out: Answer) {
            val whole = x.toLong()
            if (!inThrees || whole.toDouble() != x || whole <= 0 || x >= TOO_LONG) return super.format(x, out)
            before(out)
            var rest = whole
            var start = buffer.size
            while (rest > 0) {
                buffer[--start] = zero + (rest % 10).toInt()
                rest /= 10
            }
            var end = buffer.size
            while ((end - start) > 3) end -= 3
            while (true) {
                out.part("integer", String(buffer, start, end - start))
                if (end == buffer.size) break
                out.part("group", group)
                start = end
                end += 3
            }
            after(out)
        }
    }

    // ---- Compact

    /**
     * The compact format of Android 9 rounds a half to the even digit and ignores any other rounding mode. The next
     * number away from zero is no half any more, and rounds up as the web standard asks.
     */
    private fun noHalf(x: Double) = if (x < 0) Math.nextDown(x) else if (x > 0) Math.nextUp(x) else x

    /** A number without a currency: one ICU call, which also reports the place of the fraction. */
    private class CompactNumber(locale: ULocale, @Suppress("UNUSED_PARAMETER") options: Options) : Formatter() {
        private val compact = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)

        override fun format(x: Double, out: Answer) {
            val text = StringBuffer()
            val fraction = FieldPosition(NumberFormat.FRACTION_FIELD)
            compact.format(noHalf(x), text, fraction)
            compactParts(text, "", fraction.beginIndex, out)
        }
    }

    /** Android 9 has this in one object: the compact format takes an amount with its currency. */
    private fun amount(x: Double, currency: Currency) = CurrencyAmount(noHalf(x), currency)

    /** Finds the currency by its symbol, and the fraction by the place that ICU reports. */
    private class CompactCurrency(locale: ULocale, options: Options) : Formatter() {
        private val currency = Currency.getInstance(options.currency)
        private val symbol = currency.getSymbol(locale)
        private val compact = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)

        override fun format(x: Double, out: Answer) {
            val text = StringBuffer()
            val fraction = FieldPosition(NumberFormat.FRACTION_FIELD)
            compact.format(amount(x, currency), text, fraction)
            compactParts(text, symbol, fraction.beginIndex, out)
        }
    }

    /** One ICU call less for a new formatter: ICU reports the place of the currency, and two digits give the fraction. */
    private class CompactWithoutLookup(locale: ULocale, options: Options) : Formatter() {
        private val currency = Currency.getInstance(options.currency)
        private val compact = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)

        override fun format(x: Double, out: Answer) {
            val text = StringBuffer()
            val place = FieldPosition(NumberFormat.Field.CURRENCY)
            compact.format(amount(x, currency), text, place)
            // Two digits count, so a fraction follows "0" or is one digit long. A group has three digits.
            val first = firstDigit(text)
            val last = lastDigit(text)
            val zero = Character.digit(text[first], 10) == 0
            val hasFraction = last > first + 1 && !text[first + 1].isDigit() && (zero || last == first + 2)
            val fraction = if (hasFraction) first + 2 else last + 1
            compactParts(text, text.substring(place.beginIndex, place.endIndex), fraction, out)
        }
    }

    private fun compactParts(text: StringBuffer, symbol: String, fraction: Int, out: Answer) {
        val first = firstDigit(text)
        val end = lastDigit(text) + 1
        affix(text.substring(0, first), "compact", symbol, out)
        digits(text, first, end, fraction, out)
        affix(text.substring(end), "compact", symbol, out)
    }

    // ---- From a text to its parts

    private fun firstDigit(text: CharSequence): Int {
        var i = 0
        while (!text[i].isDigit()) i++
        return i
    }

    private fun lastDigit(text: CharSequence): Int {
        var i = text.length - 1
        while (!text[i].isDigit()) i--
        return i
    }

    /** [fraction] is where the digits after the decimal sign start, or the end of the whole digits. */
    private fun digits(text: StringBuffer, from: Int, to: Int, fraction: Int, out: Answer) {
        var i = from
        while (i < to) {
            val start = i
            if (text[i].isDigit()) {
                while (i < to && text[i].isDigit()) i++
                out.part(if (start >= fraction) "fraction" else "integer", text.substring(start, i))
            } else {
                i++
                out.part(if (i == fraction) "decimal" else "group", text.substring(start, i))
            }
        }
    }

    /** The text before or after the digits: a sign, spaces, [symbol] for the currency, and [other] for the rest. */
    private fun affix(text: String, other: String, symbol: String, out: Answer) {
        var i = 0
        while (i < text.length) {
            val start = i
            if (isSpace(text[i])) {
                while (i < text.length && isSpace(text[i])) i++
                out.part("literal", text.substring(start, i))
            } else if (symbol.isNotEmpty() && text.startsWith(symbol, i)) {
                i += symbol.length
                out.part("currency", symbol)
            } else if (text[i] == '-') {
                i++
                out.part("minusSign", "-")
            } else {
                while (i < text.length && !isSpace(text[i]) && (symbol.isEmpty() || !text.startsWith(symbol, i))) i++
                out.part(other, text.substring(start, i))
            }
        }
    }

    private fun isSpace(c: Char) = c == ' ' || c == '\u00a0' || c == '\u202f'

    private const val HALF_UP = java.math.BigDecimal.ROUND_HALF_UP
    private const val TOO_LONG = 1e15
}
