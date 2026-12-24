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

/**
 * Scratch, not for `main`: the fastest right way we know to three answers of `Intl.NumberFormat` on Android 9, with
 * nothing but `android.icu`. It is the baseline for the time of the real code, which it shares nothing with.
 *
 * It answers `format()`: only the text, and no work for parts. The commit before this one answers `formatToParts()`.
 *
 * The message in and out, the map and its lock are as in [BakeNativeIntl], so a difference in time is in the formatting.
 */
internal object IntlReference {
    /**
     * One way to answer. A formatter is made once for its locale and options, then kept. The two ways of "KRW compact"
     * differed only in how they found the parts, so they are the same code now. Both stay, to keep the row numbers.
     */
    enum class Way(val case: String, val make: (ULocale, Options) -> Formatter) {
        UNIT_ONE_CALL("unit", ::UnitWithOneCall),
        UNIT_NO_CALL("unit", ::UnitWithoutACall),
        COMPACT("KRW compact", ::CompactCurrency),
        COMPACT_NO_LOOKUP("KRW compact", ::CompactCurrency),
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
        abstract fun format(x: Double): String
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
        require(r.num() == 1.0) { "This reference answers the text only" }
        val text = synchronized(formatters) {
            formatters.getOrPut("$tag\u0000$options") { way.make(ULocale.forLanguageTag(tag), Options(options)) }.format(x)
        }
        Answer().part("literal", text).bytes()
    } catch (e: Exception) { null }

    // ---- Unit

    /** The text around the number is the same for every number of a language with one plural form, such as Korean. */
    private open class UnitWithOneCall(locale: ULocale, options: Options) : Formatter() {
        protected val number = (NumberFormat.getInstance(locale) as DecimalFormat).apply {
            maximumFractionDigits = options.fractionDigits
            setRoundingMode(HALF_UP)
        }
        protected val before: String
        protected val after: String

        init {
            require(PluralRules.forLocale(locale).keywords.size == 1) { "The unit depends on the number" }
            val one = MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT, number).formatMeasures(Measure(1, options.unit))
            before = one.substring(0, one.indexOfFirst(Char::isDigit))
            after = one.substring(one.indexOfLast(Char::isDigit) + 1)
        }

        override fun format(x: Double): String {
            require(x > -TOO_LONG && x < TOO_LONG) { "Android 9 writes a wrong text for 16 digits" }
            return before + number.format(x) + after
        }
    }

    /** Writes a whole number itself, with the signs that ICU gave once. Any other number takes the one ICU call. */
    private class UnitWithoutACall(locale: ULocale, options: Options) : UnitWithOneCall(locale, options) {
        private val zero = number.decimalFormatSymbols.zeroDigit
        private val group = number.decimalFormatSymbols.groupingSeparator
        private val inThrees = number.isGroupingUsed && number.groupingSize == 3 &&
            number.secondaryGroupingSize.let { it == 0 || it == 3 } && number.format(1000L).length == 5
        /** Room for 15 digits and 4 groups between the two texts. The text after the number is always in its place. */
        private val buffer = CharArray(before.length + 19 + after.length).also { after.toCharArray(it, it.size - after.length) }

        override fun format(x: Double): String {
            val whole = x.toLong()
            if (!inThrees || whole.toDouble() != x || whole <= 0 || x >= TOO_LONG) return super.format(x)
            var rest = whole
            var start = buffer.size - after.length
            var digits = 0
            while (rest > 0) {
                if (digits > 0 && digits % 3 == 0) buffer[--start] = group
                buffer[--start] = zero + (rest % 10).toInt()
                rest /= 10
                digits++
            }
            start -= before.length
            before.toCharArray(buffer, start)
            return String(buffer, start, buffer.size - start)
        }
    }

    // ---- Compact

    /**
     * The compact format of Android 9 rounds a half to the even digit and ignores any other rounding mode. The next
     * number away from zero is no half any more, and rounds up as the web standard asks.
     */
    private fun noHalf(x: Double) = if (x < 0) Math.nextDown(x) else if (x > 0) Math.nextUp(x) else x

    /** A number without a currency: one ICU call. */
    private class CompactNumber(locale: ULocale, @Suppress("UNUSED_PARAMETER") options: Options) : Formatter() {
        private val compact = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)

        override fun format(x: Double): String = compact.format(noHalf(x))
    }

    /** Android 9 has this in one object: the compact format takes an amount with its currency. */
    private class CompactCurrency(locale: ULocale, options: Options) : Formatter() {
        private val currency = Currency.getInstance(options.currency)
        private val compact = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)

        override fun format(x: Double): String = compact.format(CurrencyAmount(noHalf(x), currency))
    }

    private const val HALF_UP = java.math.BigDecimal.ROUND_HALF_UP
    private const val TOO_LONG = 1e15
}
