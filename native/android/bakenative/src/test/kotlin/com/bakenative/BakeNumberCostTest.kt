package com.bakenative

import android.icu.util.MeasureUnit
import android.icu.util.ULocale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Which formatters are kept for the next number. [BakeNumberAllocationTest] counts the bytes of a number. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 30, 33, 34, 35])
class BakeNumberCostTest {
    @Test
    fun theFormatterIsKept() {
        for (skeleton in numberSkeletons) {
            BakeNativeIntl.numberFormats.clear()
            number(skeleton, 1)
            val first = BakeNativeIntl.numberFormats.values.single()
            number(skeleton, 2)
            assertSame(skeleton, first, BakeNativeIntl.numberFormats.values.single())
        }
    }

    /** A unit's number needs a formatter of the older classes for each number of fraction digits, up to hundreds of them. */
    @Test
    fun fewFormattersOfAUnitAreKept() {
        val unit = MeasureUnit.KILOMETER
        val older = OlderNumberFormat(ULocale.US, NumberOptions.read("measure-unit/length-kilometer unit-width-short @## rounding-mode-half-up")) { unit }
        for (zeros in 0..60) {
            val parts = older.format("0.${"0".repeat(zeros)}1".toDouble())
            assertEquals(listOf("integer:0", "decimal:.", "fraction:${"0".repeat(zeros)}1", "literal: ", "unit:km"), parts.types.zip(parts.texts) { t, s -> "$t:$s" })
        }
        assertEquals(8, older.names.size)
    }

    private fun number(skeleton: String, i: Int) =
        checkNotNull(numberParts("ko-KR", skeleton, (12345.0 + i * 98765).toRawBits()))
}
