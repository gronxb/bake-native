package com.bakenative

import android.icu.text.CompactDecimalFormat
import android.icu.text.DateFormat
import android.icu.text.DateTimePatternGenerator
import android.icu.text.DecimalFormat
import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.text.NumberingSystem
import android.icu.text.RuleBasedCollator
import android.icu.text.SimpleDateFormat
import android.icu.lang.UCharacter
import android.icu.util.Calendar
import android.icu.util.Currency
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.icu.util.TimeZone
import android.icu.util.ULocale
import android.os.Build
import com.bakenative.newer.Numbers37
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.AttributedCharacterIterator
import java.text.CharacterIterator
import java.util.Date
import java.util.Locale

/** ICU callbacks for Hermes. The Direct host passes the binary messages in bake_intl_abi.h. */
internal object BakeNativeIntl {
    // ---- Messages: u32 length + UTF-8 strings, f64 numbers, little-endian.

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

    private class Answer {
        private val out = ByteArrayOutputStream()
        private val word = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
        fun str(s: String): Answer {
            val b = s.toByteArray(Charsets.UTF_8)
            word.clear()
            word.putInt(b.size)
            out.write(word.array(), 0, 4)
            out.write(b)
            return this
        }
        fun num(x: Double): Answer {
            word.clear()
            word.putDouble(x)
            out.write(word.array(), 0, 8)
            return this
        }
        fun part(type: String, value: String): Answer = str(type).str(value)
        fun bytes(): ByteArray = out.toByteArray()
    }

    private inline fun answer(block: () -> Answer): ByteArray? =
        try { block().bytes() } catch (e: Exception) { null }

    private fun locale(tag: String): ULocale = ULocale.forLanguageTag(tag)

    // ---- Locales and time zones

    private val available: String by lazy {
        ULocale.getAvailableLocales().joinToString("\n") { it.toLanguageTag() }
    }

    /** The device's locales, or for one locale its name with the script of CLDR's likely subtags: "zh-Hant-TW" for "zh-TW". */
    fun locales(request: ByteArray): ByteArray? = answer {
        if (request.isNotEmpty()) return@answer Answer().str(ULocale.addLikelySubtags(locale(Request(request).str())).toLanguageTag())
        Answer().str(ULocale.getDefault().toLanguageTag()).str(available)
    }

    private val zoneIds: Map<String, String> by lazy {
        TimeZone.getAvailableIDs().associateBy { it.uppercase(Locale.ROOT) }
    }

    fun timeZone(request: ByteArray): ByteArray? = answer {
        val name = Request(request).str()
        val id = if (name.isEmpty()) {
            val d = TimeZone.getDefault().id
            TimeZone.getCanonicalID(d) ?: d
        } else {
            zoneIds[name.uppercase(Locale.ROOT)]?.let { TimeZone.getCanonicalID(it) ?: it } ?: ""
        }
        Answer().str(id)
    }

    fun localeInfo(request: ByteArray): ByteArray? = answer {
        val loc = locale(Request(request).str())
        val type = Calendar.getInstance(loc).type
        val calendar = ULocale.toUnicodeLocaleType("ca", type) ?: type
        Answer().str(calendar).str(NumberingSystem.getInstance(loc).name).str(hourCycleOf(DateTimePatternGenerator.getInstance(loc).getBestPattern("j")))
    }

    /** The hour cycle of a pattern's hour field (h11, h12, h23, h24). */
    private fun hourCycleOf(pattern: String): String {
        var quoted = false
        for (c in pattern) {
            if (c == '\'') quoted = !quoted
            if (quoted) continue
            when (c) {
                'h' -> return "h12"
                'K' -> return "h11"
                'H' -> return "h23"
                'k' -> return "h24"
            }
        }
        return "h23"
    }

    // ---- Dates

    private fun style(s: String): Int = when (s) {
        "full" -> DateFormat.FULL
        "long" -> DateFormat.LONG
        "medium" -> DateFormat.MEDIUM
        "short" -> DateFormat.SHORT
        else -> DateFormat.NONE
    }

    fun datePattern(request: ByteArray): ByteArray? = answer {
        val r = Request(request)
        val loc = locale(r.str())
        val skeleton = r.str()
        val dateStyle = style(r.str())
        val timeStyle = style(r.str())
        val hourCycle = r.str()
        val pattern = if (skeleton.isNotEmpty()) {
            DateTimePatternGenerator.getInstance(loc).getBestPattern(skeleton, DateTimePatternGenerator.MATCH_HOUR_FIELD_LENGTH)
        } else {
            val f = when {
                dateStyle != DateFormat.NONE && timeStyle != DateFormat.NONE -> DateFormat.getDateTimeInstance(dateStyle, timeStyle, loc)
                timeStyle != DateFormat.NONE -> DateFormat.getTimeInstance(timeStyle, loc)
                else -> DateFormat.getDateInstance(dateStyle, loc)
            }
            withHourCycle((f as SimpleDateFormat).toPattern(), hourCycle)
        }
        Answer().str(pattern)
    }

    /** `pattern` with its hour fields in `hourCycle`'s letter (unchanged when it is empty). */
    private fun withHourCycle(pattern: String, hourCycle: String): String {
        val h = when (hourCycle) { "h11" -> 'K'; "h12" -> 'h'; "h23" -> 'H'; "h24" -> 'k'; else -> return pattern }
        var quoted = false
        val sb = StringBuilder(pattern.length)
        for (c in pattern) {
            if (c == '\'') quoted = !quoted
            sb.append(if (!quoted && (c == 'h' || c == 'H' || c == 'k' || c == 'K')) h else c)
        }
        return sb.toString()
    }

    private val dateFormats = object : LinkedHashMap<String, SimpleDateFormat>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, SimpleDateFormat>) = size > 32
    }

    fun dateFormat(request: ByteArray): ByteArray? = answer {
        val r = Request(request)
        val tag = r.str()
        val zone = r.str()
        val pattern = r.str()
        val time = r.num()
        val out = Answer()
        synchronized(dateFormats) {
            val f = dateFormats.getOrPut("$tag\u0000$zone\u0000$pattern") {
                SimpleDateFormat(pattern, locale(tag)).apply { timeZone = TimeZone.getTimeZone(zone) }
            }
            parts(f.formatToCharacterIterator(Date(time.toLong())), out) { attrs -> dateType(attrs) }
        }
        out
    }

    private fun dateType(attrs: Set<AttributedCharacterIterator.Attribute>): String {
        for (a in attrs) {
            when (a) {
                DateFormat.Field.ERA -> return "era"
                DateFormat.Field.YEAR, DateFormat.Field.EXTENDED_YEAR, DateFormat.Field.YEAR_WOY -> return "year"
                DateFormat.Field.MONTH -> return "month"
                DateFormat.Field.DAY_OF_MONTH -> return "day"
                DateFormat.Field.DAY_OF_WEEK, DateFormat.Field.DOW_LOCAL -> return "weekday"
                DateFormat.Field.AM_PM -> return "dayPeriod"
                DateFormat.Field.HOUR0, DateFormat.Field.HOUR1, DateFormat.Field.HOUR_OF_DAY0, DateFormat.Field.HOUR_OF_DAY1 -> return "hour"
                DateFormat.Field.MINUTE -> return "minute"
                DateFormat.Field.SECOND -> return "second"
                DateFormat.Field.MILLISECOND -> return "fractionalSecond"
                DateFormat.Field.TIME_ZONE -> return "timeZoneName"
            }
            // The day period fields of `B` (noon, at night) are on API 28 and later.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                (a == DateFormat.Field.AM_PM_MIDNIGHT_NOON || a == DateFormat.Field.FLEXIBLE_DAY_PERIOD)) return "dayPeriod"
        }
        return "literal"
    }

    /** Appends the runs of `it` as parts, typed by `type`; adjacent runs of one type are joined. */
    private inline fun parts(it: AttributedCharacterIterator, out: Answer, type: (Set<AttributedCharacterIterator.Attribute>) -> String) {
        var pendingType: String? = null
        val pending = StringBuilder()
        var c = it.first()
        while (c != CharacterIterator.DONE) {
            val limit = it.runLimit
            val t = type(it.attributes.keys)
            val text = StringBuilder()
            while (it.index < limit) {
                text.append(c)
                c = it.next()
            }
            if (t == pendingType && t == "literal") {
                pending.append(text)
            } else {
                if (pendingType != null) out.part(pendingType, pending.toString())
                pendingType = t
                pending.setLength(0)
                pending.append(text)
            }
        }
        if (pendingType != null) out.part(pendingType, pending.toString())
    }

    // ---- Numbers

    private val numberFormats = object : LinkedHashMap<String, Any>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Any>) = size > 32
    }

    fun numberFormat(request: ByteArray): ByteArray? = answer {
        val r = Request(request)
        val tag = r.str()
        val skeleton = r.str()
        val x = r.num()
        val out = Answer()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.CINNAMON_BUN) {
            val f = synchronized(numberFormats) {
                numberFormats.getOrPut("$tag\u0000$skeleton") { Numbers37.formatter(skeleton, locale(tag)) }
            }
            parts(Numbers37.format(f, x), out) { attrs -> numberType(attrs, x) }
        } else {
            synchronized(numberFormats) {
                val f = numberFormats.getOrPut("$tag\u0000$skeleton") { Api29.formatter(locale(tag), skeleton) } as Api29.Formatter
                Api29.format(f, x, out)
            }
        }
        out
    }

    private fun numberType(attrs: Set<AttributedCharacterIterator.Attribute>, x: Double): String {
        // The most specific field wins: a group separator is also inside the integer.
        val order = listOf(
            NumberFormat.Field.GROUPING_SEPARATOR to "group",
            NumberFormat.Field.DECIMAL_SEPARATOR to "decimal",
            NumberFormat.Field.EXPONENT_SYMBOL to "exponentSeparator",
            NumberFormat.Field.EXPONENT_SIGN to "exponentMinusSign",
            NumberFormat.Field.EXPONENT to "exponentInteger",
            NumberFormat.Field.SIGN to (if (x < 0 || (x == 0.0 && 1.0 / x < 0)) "minusSign" else "plusSign"),
            NumberFormat.Field.PERCENT to "percentSign",
            NumberFormat.Field.PERMILLE to "permilleSign",
            NumberFormat.Field.CURRENCY to "currency",
            NumberFormat.Field.FRACTION to "fraction",
            NumberFormat.Field.INTEGER to (if (x.isNaN()) "nan" else if (x.isInfinite()) "infinity" else "integer"),
        )
        for ((field, type) in order) if (field in attrs) return type
        // Both fields are public from API 31. API 30 has them hidden, so an app must not read them there.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (NumberFormat.Field.COMPACT in attrs) return "compact"
            if (NumberFormat.Field.MEASURE_UNIT in attrs) return "unit"
        }
        return "literal"
    }

    /**
     * Before API 37, NumberFormatter.forSkeleton is unavailable. Its tokens configure the older
     * formatters (DecimalFormat, CompactDecimalFormat, MeasureFormat). Sign display and the
     * unit-width variants of currencies are not available there.
     */
    private object Api29 {
        class Formatter(val number: NumberFormat, val unit: MeasureUnit?, val per: MeasureUnit?, val measure: MeasureFormat?)

        fun formatter(loc: ULocale, skeleton: String): Formatter {
            val tokens = skeleton.split(' ').filter { it.isNotEmpty() }
            val currency = tokens.firstOrNull { it.startsWith("currency/") }?.removePrefix("currency/")
            val compact = tokens.firstOrNull { it.startsWith("compact-") }
            val nf: NumberFormat = when {
                compact != null -> CompactDecimalFormat.getInstance(loc, if (compact == "compact-long") CompactDecimalFormat.CompactStyle.LONG else CompactDecimalFormat.CompactStyle.SHORT)
                currency != null -> NumberFormat.getInstance(loc, when {
                    "unit-width-iso-code" in tokens -> NumberFormat.ISOCURRENCYSTYLE
                    "unit-width-full-name" in tokens -> NumberFormat.PLURALCURRENCYSTYLE
                    "sign-accounting" in tokens -> NumberFormat.ACCOUNTINGCURRENCYSTYLE
                    else -> NumberFormat.CURRENCYSTYLE
                }).apply { this.currency = Currency.getInstance(currency) }
                "percent" in tokens -> NumberFormat.getPercentInstance(loc)
                "scientific" in tokens || "engineering" in tokens -> NumberFormat.getScientificInstance(loc)
                else -> NumberFormat.getNumberInstance(loc)
            }
            for (t in tokens) {
                when {
                    t == "group-off" -> nf.isGroupingUsed = false
                    t == "precision-integer" -> { nf.minimumFractionDigits = 0; nf.maximumFractionDigits = 0 }
                    t.startsWith(".") -> {
                        nf.minimumFractionDigits = t.count { it == '0' }
                        nf.maximumFractionDigits = t.length - 1
                    }
                    t.startsWith("@") -> (nf as? DecimalFormat)?.apply {
                        setSignificantDigitsUsed(true)
                        minimumSignificantDigits = t.count { it == '@' }
                        maximumSignificantDigits = t.length
                    }
                    t.startsWith("integer-width/+") -> nf.minimumIntegerDigits = t.length - "integer-width/+".length
                    t == "rounding-mode-half-up" -> nf.roundingMode = BigDecimal.ROUND_HALF_UP
                }
            }
            val unit = tokens.firstOrNull { it.startsWith("measure-unit/") }?.let { unitOf(it.removePrefix("measure-unit/")) }
            val per = tokens.firstOrNull { it.startsWith("per-measure-unit/") }?.let { unitOf(it.removePrefix("per-measure-unit/")) }
            val measure = unit?.let {
                val width = when {
                    "unit-width-narrow" in tokens -> MeasureFormat.FormatWidth.NARROW
                    "unit-width-full-name" in tokens -> MeasureFormat.FormatWidth.WIDE
                    else -> MeasureFormat.FormatWidth.SHORT
                }
                MeasureFormat.getInstance(loc, width, nf)
            }
            return Formatter(nf, unit, per, measure)
        }

        /** `type-subtype` (the skeleton's measure unit) as a MeasureUnit. */
        private fun unitOf(id: String): MeasureUnit? {
            val type = id.substringBefore('-')
            val subtype = id.substringAfter('-')
            return MeasureUnit.getAvailable(type).firstOrNull { it.subtype == subtype }
        }

        fun format(f: Formatter, x: Double, out: Answer) {
            val m = f.measure
            if (m != null && f.unit != null) {
                val text = if (f.per != null) m.formatMeasurePerUnit(Measure(x, f.unit), f.per, StringBuilder(), java.text.FieldPosition(0)).toString()
                    else m.format(Measure(x, f.unit))
                out.part("literal", text)
                return
            }
            parts(f.number.formatToCharacterIterator(x), out) { attrs -> numberType(attrs, x) }
        }
    }

    // ---- Collation and case mapping

    private val collators = object : LinkedHashMap<String, android.icu.text.Collator>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, android.icu.text.Collator>) = size > 16
    }

    fun collate(request: ByteArray): ByteArray? = answer {
        val r = Request(request)
        val tag = r.str()
        val sensitivity = r.str()
        val ignorePunctuation = r.str() == "true"
        val x = r.str()
        val y = r.str()
        val c = synchronized(collators) {
            collators.getOrPut("$tag\u0000$sensitivity\u0000$ignorePunctuation") {
                android.icu.text.Collator.getInstance(locale(tag)).apply {
                    // ECMA-402 sensitivities as V8 maps them onto ICU strengths.
                    strength = when (sensitivity) {
                        "base", "case" -> android.icu.text.Collator.PRIMARY
                        "accent" -> android.icu.text.Collator.SECONDARY
                        else -> android.icu.text.Collator.TERTIARY
                    }
                    (this as? RuleBasedCollator)?.let {
                        if (sensitivity == "case") it.isCaseLevel = true
                        if (ignorePunctuation) it.isAlternateHandlingShifted = true
                    }
                    freeze()
                }
            }
        }
        Answer().num(c.compare(x, y).toDouble())
    }

    fun caseMap(request: ByteArray): ByteArray? = answer {
        val r = Request(request)
        val loc = locale(r.str())
        val upper = r.str() == "upper"
        val text = r.str()
        Answer().str(if (upper) UCharacter.toUpperCase(loc, text) else UCharacter.toLowerCase(loc, text))
    }
}
