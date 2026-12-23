package com.bakenative

import com.bakenative.NumberOptions.Notation
import com.bakenative.NumberOptions.Sign
import com.bakenative.NumberOptions.Width
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class NumberOptionsTest {
    @Test
    fun readsEveryOptionOfASkeleton() {
        val o = NumberOptions.read(
            "currency/USD unit-width-iso-code compact-long .00# rounding-mode-half-up integer-width/+000 group-off sign-accounting-except-zero",
        )
        assertEquals("USD", o.currency)
        assertEquals(Width.ISO_CODE, o.width)
        assertEquals(Notation.COMPACT_LONG, o.notation)
        assertEquals(listOf(2, 3), listOf(o.minimumDigits, o.maximumDigits))
        assertFalse(o.significant)
        assertEquals(3, o.minimumIntegerDigits)
        assertFalse(o.grouping)
        assertTrue(o.accounting)
        assertEquals(Sign.EXCEPT_ZERO, o.sign)
        val unit = NumberOptions.read("measure-unit/length-kilometer per-measure-unit/duration-hour unit-width-full-name @@#")
        assertEquals(listOf("length-kilometer", "duration-hour"), listOf(unit.unit, unit.perUnit))
        assertTrue(unit.significant)
        assertEquals(listOf(2, 3), listOf(unit.minimumDigits, unit.maximumDigits))
        assertEquals(0, NumberOptions.read("percent scale/100 precision-integer").maximumDigits)
    }

    @Test
    fun refusesAnOptionItDoesNotKnow() {
        for (token in listOf("latin", "unit-width-hidden", "sign-negative", "scale/1000", "group-min2"))
            assertThrows(token, IllegalArgumentException::class.java) { NumberOptions.read("precision-integer $token") }
    }

    @Test
    fun aSignIsPutWhereTheLocaleHasTheMinus() {
        fun signs(pattern: String) = listOf(OlderNumberFormat.NO_SIGN, OlderNumberFormat.MINUS, OlderNumberFormat.PLUS)
            .map { OlderNumberFormat.signed(pattern, it) }
        assertEquals(listOf("#,##0%", "-#,##0%", "+#,##0%"), signs("#,##0%"))
        assertEquals(listOf("¤#", "(¤#)", "+¤#"), signs("¤#;(¤#)"))
        assertEquals(listOf("¤ #", "¤ -#", "¤ +#"), signs("¤ #;¤ -#"))
    }
}
