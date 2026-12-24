package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeTextTypographyTest {

    @Test
    fun canvasFamilyFallbackUsesTheSameAdvancesAsChatLayout() {
        val measurer = BakeTextMeasurer(2.625f)
        val families = "Helvetica Neue,Helvetica,Arial," + BakeTypefaceCache.currentDefaultFamily()
        fun advance(text: String) = measurer.measureStyled(families, text, 15f, 400, false, 1, -1f, 0)
        for (text in listOf("iii", "WWW", "hello world")) {
            assertEquals(measurer.measure(text, 15f, 400, 1, -1f), advance(text))
        }
        assertTrue(advance("iii") < advance("WWW"))
    }

    @Test
    fun paragraphAdvancesMatchSingleLineMeasurementAtFractionalDensity() {
        val measurer = BakeTextMeasurer(2.625f)
        val text = "Hello 🌄 world"
        val widths = measurer.runAdvances("", text, 16f, 700, false, false, 0)
        assertEquals(0f, widths[7], 0f)
        val packed = measurer.measure(text, 16f, 700, 1, -1f)
        assertEquals(Float.fromBits((packed ushr 32).toInt()), widths.take(text.length).sum(), 0.02f)
    }

    /** One call for a text in both directions gives the widths its parts have in calls of their own. */
    @Test
    fun aTextInBothDirectionsIsMeasuredInOneCall() {
        val measurer = BakeTextMeasurer(2.625f)
        val parts = listOf("\u05d0\u05d1 " to true, "120" to false, " " to true, "AVA (x)" to false)
        val alone = parts.flatMap { (text, rtl) ->
            measurer.runAdvances("", text, 16f, 400, false, rtl, 0).take(text.length)
        }
        val text = parts.joinToString("") { it.first }
        var end = 0
        // The array is kept by the core and longer than needed. What is after the last part has no say.
        val cuts = IntArray(16) { 99 }
        parts.forEachIndexed { i, (part, rtl) ->
            end += part.length
            cuts[i] = end * 2 + if (rtl) 1 else 0
        }
        val together = measurer.runAdvances("", text, 16f, 400, false, false, 0, cuts)
        assertEquals(alone, together.take(text.length))
        // No new array for the next text.
        assertSame(together, measurer.runAdvances("", "one", 16f, 400, false, false, 0))
    }

    /** A text longer than every one before it, then a short one. */
    @Test
    fun advancesOfALongTextDoNotStayInAShortOne() {
        val measurer = BakeTextMeasurer(2.625f)
        val short = measurer.runAdvances("", "one", 16f, 400, false, false, 0).take(3)
        val long = measurer.runAdvances("", "W".repeat(200), 16f, 400, false, false, 0)
        assertTrue(long.size >= 200 && long.take(200).all { it > 0f })
        assertEquals(short, measurer.runAdvances("", "one", 16f, 400, false, false, 0).take(3))
    }

    @Test
    fun mixedRunsAndSingleFaceShareLineBreaksAndClamping() {
        val measurer = BakeTextMeasurer(2.625f)
        val text = "one two\r\nthree four five"
        val face = Typeface.DEFAULT
        val runs = listOf(BakeFontRun(0, 4, face), BakeFontRun(4, text.length, face))
        for (width in listOf(-1f, 42f, 400f)) for (lines in 0..2) {
            val plain = measurer.measureFace(text, 16f, face, lines, width)
            assertEquals(plain, measurer.measureFace(text, 16f, face, lines, width, runs = runs))
        }
    }

    @Test
    fun fontFeatureSettingsForNumericMapsAllBitsInOrder() {
        assertNull(fontFeatureSettingsForNumeric(0))
        // Unsupported high bits (5..7) alone produce null.
        assertNull(fontFeatureSettingsForNumeric(0xE0))

        assertEquals("\"lnum\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_LINING))
        assertEquals("\"onum\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_OLDSTYLE))
        assertEquals("\"pnum\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_PROPORTIONAL))
        assertEquals("\"tnum\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_TABULAR))
        assertEquals("\"zero\" 1", fontFeatureSettingsForNumeric(FONT_VARIANT_NUMERIC_SLASHED_ZERO))

        assertEquals(
            "\"lnum\" 1, \"tnum\" 1, \"zero\" 1",
            fontFeatureSettingsForNumeric(
                FONT_VARIANT_NUMERIC_LINING or FONT_VARIANT_NUMERIC_TABULAR or FONT_VARIANT_NUMERIC_SLASHED_ZERO,
            ),
        )
        assertEquals(
            "\"lnum\" 1, \"onum\" 1, \"pnum\" 1, \"tnum\" 1, \"zero\" 1",
            fontFeatureSettingsForNumeric(0xFF),
        )
    }

    @Test
    fun bakeTextInputPlaceholderColorSetsAndRestoresDefault() {
        val ctx = RuntimeEnvironment.getApplication()
        val input = BakeTextInput(ctx)
        val initialHintColor = input.currentHintTextColor

        val customColor = Color.argb(0xCC, 0x12, 0x34, 0x56)
        input.applyPlaceholderColor(hasColor = true, argb = customColor)
        assertEquals(customColor, input.currentHintTextColor)

        input.applyPlaceholderColor(hasColor = false, argb = 0)
        assertEquals(initialHintColor, input.currentHintTextColor)

        // Also verify BakeTextArea inherits BakeTextInput placeholder + font-variant-numeric behavior.
        val area = BakeTextArea(ctx)
        val initialAreaHintColor = area.currentHintTextColor
        area.applyPlaceholderColor(hasColor = true, argb = Color.RED)
        assertEquals(Color.RED, area.currentHintTextColor)
        area.applyPlaceholderColor(hasColor = false, argb = 0)
        assertEquals(initialAreaHintColor, area.currentHintTextColor)

        area.applyFontVariantNumeric(FONT_VARIANT_NUMERIC_TABULAR or FONT_VARIANT_NUMERIC_SLASHED_ZERO)
        assertEquals("\"tnum\" 1, \"zero\" 1", area.fontFeatureSettings)
        area.applyFontVariantNumeric(0)
        assertNull(area.fontFeatureSettings)
    }

    @Test
    fun textMeasurerSupportsFontVariantNumericWithoutExplicitFamily() {
        val measurer = BakeTextMeasurer(density = 2f)
        fun unpackW(packed: Long): Float = java.lang.Float.intBitsToFloat((packed ushr 32).toInt())

        // Empty family + fontVariantNumeric == 0 returns 0L (delegate to default measure_text).
        assertEquals(0L, measurer.measureStyled("", "0123456789", 16f, 400, false, 1, 300f, 0, 0))

        // Empty family + fontVariantNumeric != 0 measures via default typeface with OpenType feature applied.
        val plain = measurer.measure("0123456789", 16f, 400, 1, 300f)
        val packedTnum = measurer.measureStyled(
            "",
            "0123456789",
            16f,
            400,
            false,
            1,
            300f,
            0,
            FONT_VARIANT_NUMERIC_TABULAR,
        )
        assertTrue("Expected non-zero width for tabular-nums measurement", unpackW(packedTnum) > 0f)
        val narrow = measurer.measure("0123456789", 16f, 400, 1, 10f)
        assertTrue(unpackW(narrow) <= 10f)
        assertEquals(plain, measurer.measure("0123456789", 16f, 400, 1, 300f))
    }
}
