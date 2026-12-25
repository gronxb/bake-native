package com.bakenative

import android.icu.text.DateFormat
import android.icu.text.DateTimePatternGenerator
import android.icu.text.NumberingSystem
import android.icu.text.RuleBasedCollator
import android.icu.text.SimpleDateFormat
import android.icu.lang.UCharacter
import android.icu.util.Calendar
import android.icu.util.MeasureUnit
import android.icu.util.TimeZone
import android.icu.util.ULocale
import android.os.Build
import com.bakenative.newer.Numbers31
import com.bakenative.newer.Numbers37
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
        fun atEnd() = !buf.hasRemaining()
    }

    private class Answer {
        private var out = ByteArray(128)
        private var size = 0

        private fun need(count: Int) {
            if (size + count > out.size) out = out.copyOf(maxOf(out.size * 2, size + count))
        }

        private fun int(x: Int) {
            need(4)
            out[size] = x.toByte()
            out[size + 1] = (x shr 8).toByte()
            out[size + 2] = (x shr 16).toByte()
            out[size + 3] = (x shr 24).toByte()
            size += 4
        }

        /** No loop over the characters: a new process runs it slowly until Android has compiled it. */
        fun str(s: String): Answer {
            val b = s.toByteArray(Charsets.UTF_8)
            int(b.size)
            need(b.size)
            System.arraycopy(b, 0, out, size, b.size)
            size += b.size
            return this
        }
        fun num(x: Double): Answer {
            val bits = x.toRawBits()
            int(bits.toInt())
            int((bits ushr 32).toInt())
            return this
        }
        fun part(type: String, value: String): Answer = str(type).str(value)
        fun bytes(): ByteArray = out.copyOf(size)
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

    /**
     * Shared by all JavaScript threads: the root's and each worker's.
     * Lock order: never take this lock while holding an OlderNumberFormat's. No number is written under this one, so no
     * thread has both.
     */
    internal val numberFormats: MutableMap<String, Any> = object : LinkedHashMap<String, Any>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Any>) = size > 32
    }

    fun numberFormat(request: ByteArray): ByteArray? = answer {
        val r = Request(request)
        val tag = r.str()
        val skeleton = r.str()
        // ICU shows the sign bit of a NaN: "-NaN".
        val x = r.num().let { if (it.isNaN()) Double.NaN else it }
        // A Hermes that does not say it gets the parts.
        val textOnly = !r.atEnd() && r.num() == 1.0
        val key = "$tag\u0000$skeleton"
        val f = synchronized(numberFormats) { numberFormats.getOrPut(key) { numberFormatter(skeleton, numberLocale(tag)) } }
        val number = if (f is OlderNumberFormat) null else textUnlessIcuCannotName(skeleton) {
            // An if, not check(): Android Lint does not read an API level from check().
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Numbers31.format(f, x) else error("no newer formatter on API ${Build.VERSION.SDK_INT}")
        }
        // The older formatter stays for the next numbers. Another thread can have put it there already.
        val older = if (number != null) null else f as? OlderNumberFormat ?: synchronized(numberFormats) {
            numberFormats[key] as? OlderNumberFormat ?: olderFormat(skeleton, numberLocale(tag)).also { numberFormats[key] = it }
        }
        if (textOnly) return@answer Answer().part("literal", older?.text(x) ?: number.toString())
        val parts = if (older != null) older.format(x)
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Numbers31.parts(checkNotNull(number), x)
            else error("no newer formatter on API ${Build.VERSION.SDK_INT}")
        val percentUnit = number != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.CINNAMON_BUN && "measure-unit/concentr-percent" in skeleton
        val out = Answer()
        for (i in parts.types.indices)
            out.part(parts.types[i].let { if (percentUnit && it == "percentSign") "unit" else it }, parts.texts[i])
        out
    }

    /**
     * ECMA-402 has only numbering systems of ten digits. For another one, such as "roman" or "native", Chromium takes the
     * locale's own digits.
     */
    private fun numberLocale(tag: String): ULocale {
        val asked = locale(tag)
        val name = asked.getKeywordValue("numbers") ?: return asked
        val simple = name !in setOf("native", "traditional", "traditio", "finance") && NumberingSystem.getInstanceByName(name)?.isAlgorithmic == false
        return if (simple) asked else asked.setKeywordValue("numbers", null)
    }

    private fun numberFormatter(skeleton: String, locale: ULocale): Any = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.CINNAMON_BUN -> Numbers37.formatter(skeleton, locale)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
            Numbers31.formatter(NumberOptions.read(skeleton), locale) { checkNotNull(unitOf(it)) }
        else -> olderFormat(skeleton, locale)
    }

    private fun olderFormat(skeleton: String, locale: ULocale) = OlderNumberFormat(locale, NumberOptions.read(skeleton), ::unitOf)

    /** `type-subtype` (the skeleton's measure unit) as a MeasureUnit; null when this Android version has no such unit. */
    private fun unitOf(id: String): MeasureUnit? {
        val subtype = id.substringAfter('-')
        return MeasureUnit.getAvailable(id.substringBefore('-')).firstOrNull { it.subtype == subtype }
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
