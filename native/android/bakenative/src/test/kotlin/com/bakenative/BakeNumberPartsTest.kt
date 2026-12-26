package com.bakenative

import android.icu.number.FormattedNumber
import android.icu.text.NumberFormat
import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import com.bakenative.newer.Numbers31
import java.text.AttributedCharacterIterator
import java.text.CharacterIterator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * [Numbers31.parts] reads the fields by position. ICU's own AttributedCharacterIterator says which fields each character
 * has, so both must give the same parts, for every option of chromium.tsv, in the direction of Latin, Arabic and Hebrew.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33, 34, 35])
class BakeNumberPartsTest {
    private val values = listOf(0.0, -0.0, 1.0, 2.0, -5.0, 0.123, -12345.678, 98765432.1, 1.0E21, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY)

    @Test
    fun thePartsAreThoseOfTheCharacterIterator() {
        val skeletons = numberTable("chromium.tsv").map { it[3] }.distinct()
        val faults = ArrayList<String>()
        val types = HashMap<String, Int>()
        var numbers = 0
        for (locale in listOf("en-US", "ko-KR", "de-DE", "hi-IN", "ar-EG", "fa-IR", "he-IL", "ur-PK")) for (skeleton in skeletons) {
            val formatter = Numbers31.formatter(NumberOptions.read(skeleton), ULocale.forLanguageTag(locale), ::unit)
            for (x in values) {
                val number = textUnlessIcuCannotName(skeleton) { Numbers31.format(formatter, x) } ?: continue
                val expected = partsOfIterator((number as FormattedNumber).toCharacterIterator(), x)
                val parts = Numbers31.parts(number, x)
                val shown = parts.types.zip(parts.texts)
                numbers++
                for ((type) in shown) types.merge(type, 1, Int::plus)
                if (shown != expected) faults += "$locale $skeleton $x: $shown, not $expected"
            }
        }
        println("API ${RuntimeEnvironment.getApiLevel()}: $numbers numbers, ${faults.size} with other parts; $types")
        assertEquals("", faults.take(20).joinToString("\n"))
        assertTrue("$types", types.keys.containsAll(listOf("group", "decimal", "fraction", "integer", "minusSign", "plusSign", "percentSign", "currency", "compact", "unit", "literal", "exponentSeparator", "exponentInteger", "nan", "infinity")))
    }

    private fun unit(id: String): MeasureUnit =
        MeasureUnit.getAvailable(id.substringBefore('-')).first { it.subtype == id.substringAfter('-') }

    /** One part for each run of characters with the same fields; neighbouring literals are one. */
    private fun partsOfIterator(text: AttributedCharacterIterator, x: Double): List<Pair<String, String>> {
        val parts = NumberParts()
        var c = text.first()
        while (c != CharacterIterator.DONE) {
            val limit = text.runLimit
            val fields = text.attributes.keys
            val type = when {
                NumberFormat.Field.GROUPING_SEPARATOR in fields -> "group"
                NumberFormat.Field.DECIMAL_SEPARATOR in fields -> "decimal"
                NumberFormat.Field.EXPONENT_SYMBOL in fields -> "exponentSeparator"
                NumberFormat.Field.EXPONENT_SIGN in fields -> "exponentMinusSign"
                NumberFormat.Field.EXPONENT in fields -> "exponentInteger"
                NumberFormat.Field.SIGN in fields -> if (x < 0 || (x == 0.0 && 1 / x < 0)) "minusSign" else "plusSign"
                NumberFormat.Field.PERCENT in fields -> "percentSign"
                NumberFormat.Field.PERMILLE in fields -> "permilleSign"
                NumberFormat.Field.CURRENCY in fields -> "currency"
                NumberFormat.Field.FRACTION in fields -> "fraction"
                NumberFormat.Field.INTEGER in fields -> if (x.isNaN()) "nan" else if (x.isInfinite()) "infinity" else "integer"
                NumberFormat.Field.COMPACT in fields -> "compact"
                NumberFormat.Field.MEASURE_UNIT in fields -> "unit"
                else -> "literal"
            }
            val run = StringBuilder()
            while (text.index < limit) {
                run.append(c)
                c = text.next()
            }
            parts.add(type, run.toString())
        }
        return parts.types.zip(parts.texts)
    }
}
