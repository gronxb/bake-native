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

    /** A pair of letters is measured behind the text it belongs to. It changes nothing in that text. */
    @Test
    fun aPairBehindATextDoesNotChangeItsAdvances() {
        val measurer = BakeTextMeasurer(2.625f)
        for ((text, pair, rtl) in listOf(
            Triple("Ve\u0301", "AV", 0), Triple("\u05D1 \u0645\u062D", "\u05D0\u05D1", 1), Triple("W".repeat(3000), "AW", 0),
        )) {
            val alone = measurer.runAdvances("", text, 16f, 400, false, rtl == 1, 0).take(text.length)
            val cuts = listOf(0, 2, 3, 4).map { (text.length + it) * 2 + rtl }.toIntArray()
            val together = measurer.runAdvances("", text + pair + pair, 16f, 400, false, false, 0, cuts)
            assertEquals(text.take(9), alone, together.take(text.length))
        }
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
    fun computeUnderlineRectCssMatchesChromiumFormula() {
        // Matches bake_core::text_extras::compute_underline_rect reference cases.
        assertEquals(BakeUnderlineRect(40f, 1f), computeUnderlineRectCss(39f, 16f, null))
        assertEquals(BakeUnderlineRect(40f, 1f), computeUnderlineRectCss(39f, 16f, Float.NaN))
        assertEquals(BakeUnderlineRect(119f, 1f), computeUnderlineRectCss(119f, 16f, 0f))
        assertEquals(BakeUnderlineRect(282f, 1f), computeUnderlineRectCss(279f, 16f, 3f))
        assertEquals(BakeUnderlineRect(363f, 1f), computeUnderlineRectCss(359f, 16f, 4f))

        assertEquals(BakeUnderlineRect(50f, 2f), computeUnderlineRectCss(48f, 24f, null))
        assertEquals(BakeUnderlineRect(171f, 2f), computeUnderlineRectCss(168f, 24f, 3f))
        assertEquals(BakeUnderlineRect(226f, 2f), computeUnderlineRectCss(228f, 24f, -2f))
        assertEquals(BakeUnderlineRect(294f, 2f), computeUnderlineRectCss(288f, 24f, 6f))
    }

    @Test
    fun computeUnderlineRectPxScalesCleanlyWithDensity() {
        // 16px CSS font at 2x density (32px physical), baseline 39dp (78px physical), auto offset -> top 40dp (80px), h 1dp (2px)
        assertEquals(
            BakeUnderlineRect(80f, 2f),
            computeUnderlineRectPx(baselinePx = 78f, fontSizePx = 32f, explicitOffsetCssPx = null, density = 2f),
        )
        // 24px CSS font at 3x density (72px physical), baseline 48dp (144px physical), offset 3dp -> top 51dp (153px), h 2dp (6px)
        assertEquals(
            BakeUnderlineRect(153f, 6f),
            computeUnderlineRectPx(baselinePx = 144f, fontSizePx = 72f, explicitOffsetCssPx = 3f, density = 3f),
        )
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
    fun bakeTextInputPlaceholderColorSetsAndCanBeTransparent() {
        val ctx = RuntimeEnvironment.getApplication()
        val input = BakeTextInput(ctx)

        val customColor = Color.argb(0xCC, 0x12, 0x34, 0x56)
        input.applyPlaceholderColor(customColor)
        assertEquals(customColor, input.currentHintTextColor)

        input.applyPlaceholderColor(0)
        assertEquals(0, input.currentHintTextColor)

        // Also verify BakeTextArea inherits BakeTextInput placeholder + font-variant-numeric behavior.
        val area = BakeTextArea(ctx)
        area.applyPlaceholderColor(Color.RED)
        assertEquals(Color.RED, area.currentHintTextColor)
        area.applyPlaceholderColor(0)
        assertEquals(0, area.currentHintTextColor)

        area.applyFontVariantNumeric(FONT_VARIANT_NUMERIC_TABULAR or FONT_VARIANT_NUMERIC_SLASHED_ZERO)
        assertEquals("\"tnum\" 1, \"zero\" 1", area.fontFeatureSettings)
        area.applyFontVariantNumeric(0)
        assertNull(area.fontFeatureSettings)
    }

    /** The core gives a disabled field its colors, so Android must not dim them again (#1161). */
    @Test
    fun aDisabledFieldKeepsTheColorsOfTheCore() {
        val ctx = RuntimeEnvironment.getApplication()
        for (field in listOf(BakeTextInput(ctx), BakeTextArea(ctx))) {
            field.applyTextStyle(0xFF545454.toInt(), 16f, 400, false, 0, 0f, 0f, 0f, 0f)
            field.applyPlaceholderColor(0xFF757575.toInt())
            field.applyControlValue("text", true)
            assertEquals(false, field.isEnabled)
            val disabled = intArrayOf(-android.R.attr.state_enabled)
            assertEquals(0xFF545454.toInt(), field.currentTextColor)
            assertEquals(0xFF545454.toInt(), field.textColors.getColorForState(disabled, 0))
            assertEquals(0xFF757575.toInt(), field.currentHintTextColor)
            assertEquals(0xFF757575.toInt(), field.hintTextColors.getColorForState(disabled, 0))
            assertEquals(1f, field.alpha)
        }

        /** A field in the three colors of a disabled one, over white. */
        fun picture(disabled: Boolean, textArgb: Int): Bitmap {
            val field = BakeTextInput(ctx)
            field.applyFrame(0, 0, 160, 40)
            field.applyVisual(0x4DEFEFEF, 0f, 0f, 0f, 0f, 2f, 0x4D767676, 1f, false, 0f)
            field.applyTextStyle(textArgb, 24f, 700, false, 0, 4f, 4f, 4f, 4f)
            field.applyControlValue("MMMM", disabled)
            return Bitmap.createBitmap(160, 40, Bitmap.Config.ARGB_8888).apply {
                eraseColor(Color.WHITE)
                field.draw(Canvas(this))
            }
        }
        val gray = 0xFF545454.toInt()
        val enabled = picture(false, gray)
        assertTrue("text, background and border are drawn alike", picture(true, gray).sameAs(enabled))
        assertTrue("the picture has the background", enabled.getPixel(150, 6) != Color.WHITE)
        assertTrue("the picture has the border", enabled.getPixel(150, 0) != enabled.getPixel(150, 6))
        assertTrue("the picture has the text", !picture(false, Color.RED).sameAs(enabled))
    }

    @Test
    fun bakeTextUnderlineOffsetShiftsPaintedUnderlineYForLtrAndRtl() {
        val ctx = RuntimeEnvironment.getApplication()

        fun lowestNonWhiteY(textDirection: Int, offsetDp: Float): Int {
            val view = BakeText(ctx)
            view.applyFrame(0, 0, 160, 60)
            view.applyText(
                str = "      ",
                argb = Color.BLACK,
                fontSizePx = 16f,
                weight = 400,
                maxLines = 1,
                textAlign = 0,
                textDecoration = 1,
                direction = textDirection,
            )
            view.applyTextExtras(
                fontFamilyCsv = "",
                fontSynthesis = FONT_SYNTHESIS_ALL,
                textShadowSpec = "",
                fontVariantNumeric = 0,
                underlineOffsetDp = offsetDp,
            )
            val bmp = Bitmap.createBitmap(160, 60, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
            view.draw(Canvas(bmp))
            var maxY = -1
            for (y in 0 until bmp.height) {
                for (x in 0 until bmp.width) {
                    if (bmp.getPixel(x, y) != Color.WHITE && y > maxY) {
                        maxY = y
                    }
                }
            }
            return maxY
        }

        // LTR: explicit 8dp offset must shift underline significantly below 0dp offset.
        val ltrZero = lowestNonWhiteY(textDirection = 0, offsetDp = 0f)
        val ltrEight = lowestNonWhiteY(textDirection = 0, offsetDp = 8f)
        assertTrue("Expected LTR underline pixels at offset 0 (got $ltrZero)", ltrZero >= 0)
        assertTrue("Expected LTR underline at offset 8 ($ltrEight) below offset 0 ($ltrZero)", ltrEight >= ltrZero + 6)

        // RTL: explicit 8dp offset must also shift underline significantly below 0dp offset.
        val rtlZero = lowestNonWhiteY(textDirection = 1, offsetDp = 0f)
        val rtlEight = lowestNonWhiteY(textDirection = 1, offsetDp = 8f)
        assertTrue("Expected RTL underline pixels at offset 0 (got $rtlZero)", rtlZero >= 0)
        assertTrue("Expected RTL underline at offset 8 ($rtlEight) below offset 0 ($rtlZero)", rtlEight >= rtlZero + 6)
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
