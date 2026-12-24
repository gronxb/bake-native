package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeTextLayoutMathTest {
    private fun BakeTextLayoutMath.unpackFirstFloat(packed: Long): Float =
        java.lang.Float.intBitsToFloat((packed ushr 32).toInt())

    private fun BakeTextLayoutMath.unpackSecondFloat(packed: Long): Float =
        java.lang.Float.intBitsToFloat((packed and 0xFFFFFFFFL).toInt())

    @Test
    fun chromiumBaselineFloorsHalfLeading() {
        // lineH = 25, contentArea = 20 -> halfLeading = 2.5 -> floor = 2 -> 10 + 2 + 16 = 28
        assertEquals(28f, chromiumBaseline(top = 10f, lineH = 25f, ascent = 16f, contentArea = 20f), 1e-4f)
        // Tight line-height (negative leading): (16 - 21) * 0.5 = -2.5 -> floor = -3 -> 0 - 3 + 16 = 13
        assertEquals(13f, chromiumBaseline(top = 0f, lineH = 16f, ascent = 16f, contentArea = 21f), 1e-4f)
    }

    @Test
    fun explicitHyphenBreaksInsertsZwspOnlyBetweenWordAndLetter() {
        val plain = "hello world"
        assertSame(plain, withExplicitHyphenBreaks(plain))
        assertEquals("app-\u200Bowned", withExplicitHyphenBreaks("app-owned"))
        assertEquals("end-\u200Bto-\u200Bend", withExplicitHyphenBreaks("end-to-end"))
        // Negative numbers, CLI flags, spaced dashes must remain untouched
        assertEquals("-14.43%", withExplicitHyphenBreaks("-14.43%"))
        assertEquals("--flag", withExplicitHyphenBreaks("--flag"))
        assertEquals("a - b", withExplicitHyphenBreaks("a - b"))
        assertEquals("10-20", withExplicitHyphenBreaks("10-20"))
    }

    @Test
    fun countHardBreakLinesHandlesCrLfAndMaxLines() {
        assertEquals(1, BakeTextLayoutMath.countHardBreakLines("abc", 0))
        assertEquals(3, BakeTextLayoutMath.countHardBreakLines("a\nb\nc", 0))
        assertEquals(3, BakeTextLayoutMath.countHardBreakLines("a\r\nb\rc", 0))
        assertEquals(2, BakeTextLayoutMath.countHardBreakLines("a\nb\nc", 2))
    }

    @Test
    fun ceilDeviceLayoutUnitDpQuantizesToOneSixtyFourthPx() {
        assertEquals(0f, BakeTextLayoutMath.ceilDeviceLayoutUnitDp(0f, 2f), 0f)
        assertEquals(0f, BakeTextLayoutMath.ceilDeviceLayoutUnitDp(-3f, 2f), 0f)
        assertEquals(50f, BakeTextLayoutMath.ceilDeviceLayoutUnitDp(100f, 2f), 1e-5f)
        // 100.01 px -> ceil(6400.64) = 6401 -> 6401 / 128 = 50.0078125 dp
        assertEquals(6401f / 128f, BakeTextLayoutMath.ceilDeviceLayoutUnitDp(100.01f, 2f), 1e-5f)
    }

    @Test
    fun packAndUnpackFloatsRoundTrip() {
        val packed = BakeTextLayoutMath.packFloats(123.75f, 45.25f)
        assertEquals(123.75f, BakeTextLayoutMath.unpackFirstFloat(packed), 0f)
        assertEquals(45.25f, BakeTextLayoutMath.unpackSecondFloat(packed), 0f)

        val zeroPacked = BakeTextLayoutMath.packFloats(0f, -12.5f)
        assertEquals(0f, BakeTextLayoutMath.unpackFirstFloat(zeroPacked), 0f)
        assertEquals(-12.5f, BakeTextLayoutMath.unpackSecondFloat(zeroPacked), 0f)
    }

    @Test
    fun firstPrivateUseCodePointDetectsBmpAndSupplementaryPua() {
        assertEquals(-1, BakeTextLayoutMath.firstPrivateUseCodePoint("Hello 123"))
        assertEquals(0xE001, BakeTextLayoutMath.firstPrivateUseCodePoint("icon \uE001 here"))
        val suppPua = String(Character.toChars(0xF0010))
        assertEquals(0xF0010, BakeTextLayoutMath.firstPrivateUseCodePoint("x$suppPua"))
    }

    @Test
    fun resolveTypefaceStyleRespectsSynthesisAndCustomFaces() {
        val systemBold = BakeTextLayoutMath.resolveTypefaceStyle(
            weight = 700, italic = true, fontSynthesis = FONT_SYNTHESIS_ALL,
            faceWeight = null, faceItalic = false,
        )
        assertEquals(700, systemBold.effectiveWeight)
        assertEquals(true, systemBold.effectiveItalic)

        val noSynth = BakeTextLayoutMath.resolveTypefaceStyle(
            weight = 700, italic = true, fontSynthesis = 0,
            faceWeight = null, faceItalic = false,
        )
        assertEquals(400, noSynth.effectiveWeight)
        assertEquals(false, noSynth.effectiveItalic)
        assertNotEquals(systemBold.cacheKey, noSynth.cacheKey)

        // Custom base with real bold face honors weight even when synthesis is disabled
        val customRealBold = BakeTextLayoutMath.resolveTypefaceStyle(
            weight = 700, italic = true, fontSynthesis = 0,
            faceWeight = 700, faceItalic = false,
        )
        assertEquals(700, customRealBold.effectiveWeight)
        assertEquals(false, customRealBold.effectiveItalic)

        // A regular file alone is emboldened and slanted, as in a browser
        val customSingleWeight = BakeTextLayoutMath.resolveTypefaceStyle(
            weight = 700, italic = true, fontSynthesis = FONT_SYNTHESIS_ALL,
            faceWeight = 400, faceItalic = false,
        )
        assertEquals(700, customSingleWeight.effectiveWeight)
        assertEquals(true, customSingleWeight.effectiveItalic)
    }

    @Test
    fun aFaceIsEmboldenedOnlyFrom600UpAndOnlyBelow600() {
        // Android emboldens from 600 up when the style is 200 or more above the face.
        fun emboldens(weight: Int, face: Int, synthesis: Int = FONT_SYNTHESIS_ALL): Boolean {
            val style = BakeTextLayoutMath.resolveTypefaceStyle(weight, false, synthesis, face, false).effectiveWeight
            return style >= 600 && style - face >= 200
        }
        for (weight in listOf(100, 400, 500, 501, 599, 600, 700, 800, 900)) {
            for (face in listOf(100, 400, 500, 599)) assertEquals("$weight on $face", weight >= 600, emboldens(weight, face))
            for (face in listOf(600, 700, 900)) assertEquals("$weight on $face", false, emboldens(weight, face))
            assertEquals("font-synthesis: none at $weight", false, emboldens(weight, 400, 0))
        }
    }

    @Test
    fun computeEffectiveLayoutWidthAndDropLastCodePoint() {
        // maxLines=1, overflow=clip(0) uses max(availW, desiredW)
        assertEquals(180, BakeTextLayoutMath.computeEffectiveLayoutWidth(100, 180, 6, 1, 0, false, true))
        // Within tolerance for single-line box
        assertEquals(104, BakeTextLayoutMath.computeEffectiveLayoutWidth(100, 104, 6, 0, 0, true, true))
        // Multi-line with spaces beyond tolerance stays at availW
        assertEquals(100, BakeTextLayoutMath.computeEffectiveLayoutWidth(100, 120, 6, 0, 0, false, true))

        // A box as wide as its longest line, 100.4 px, keeps that line.
        assertTrue(BakeTextLayoutMath.isSizedToText(100.4f, 100.39f))
        assertFalse(BakeTextLayoutMath.isSizedToText(100.4f, 100.8f))
        assertFalse(BakeTextLayoutMath.isSizedToText(120f, 100.4f))
        assertEquals(101, BakeTextLayoutMath.computeEffectiveLayoutWidth(100, 101, 6, 0, 0, false, true, sizedToText = true))

        assertEquals("ab", BakeTextLayoutMath.dropLastCodePoint("abc"))
        val withEmoji = "hi\uD83D\uDE00"
        assertEquals("hi", BakeTextLayoutMath.dropLastCodePoint(withEmoji))
        assertEquals("", BakeTextLayoutMath.dropLastCodePoint(""))
    }

    @Test
    fun overflowingNoWrapLineStartsAtThePaddingEdge() {
        assertEquals(20f, BakeTextLayoutMath.computeLineOrigin(20f, 140f, 148f, 1, 0f, false, true), 0f)
        assertEquals(24f, BakeTextLayoutMath.computeLineOrigin(20f, 148f, 140f, 1, 0f, false, true), 0f)
    }

    @Test
    fun lineOriginDecorationAndRtlOffsetMath() {
        // Pre-API-35 shifts start left by half tracking, decorationStartX compensates back
        val originPre35 = BakeTextLayoutMath.computeLineOrigin(10f, 100f, 40f, textAlign = 1, letterSpacingPx = 4f, adjustPreApi35Tracking = true)
        assertEquals(38f, originPre35, 1e-4f)
        assertEquals(40f, BakeTextLayoutMath.computeDecorationStartX(originPre35, 4f, adjustPreApi35Tracking = true), 1e-4f)

        val originApi35 = BakeTextLayoutMath.computeLineOrigin(10f, 100f, 40f, textAlign = 2, letterSpacingPx = 4f, adjustPreApi35Tracking = false)
        assertEquals(70f, originApi35, 1e-4f)

        val dec = BakeTextLayoutMath.computeDecorationMetrics(baselineY = 20f, textSizePx = 30f)
        assertEquals(2f, dec.underlineThickness, 1e-4f)
        assertEquals(21f, dec.underlineTop, 1e-4f)
        assertEquals(2f, dec.strikeThickness, 1e-4f)
        assertEquals(10f, dec.strikeTop, 1e-4f)

        // Lines start at the top of the content box, however high it is
        assertEquals(5f + 2f + 12f, BakeTextLayoutMath.lineBaseline(0, 5f, 20f, ascentPx = 12f, textH = 16f), 0f)
        assertEquals(25f + 2f + 12f, BakeTextLayoutMath.lineBaseline(1, 5f, 20f, ascentPx = 12f, textH = 16f), 0f)
        assertEquals(21f + 12f, BakeTextLayoutMath.lineBaseline(1, 5f, 0f, ascentPx = 12f, textH = 16f), 0f)

        // RTL default start aligns to right edge
        assertEquals(40f, BakeTextLayoutMath.computeRtlLineDx(textDirection = 1, textAlign = 0, contentWF = 100f, lineLeft = 10f, lineRight = 60f), 1e-4f)
        // Center alignment
        assertEquals(15f, BakeTextLayoutMath.computeRtlLineDx(textDirection = 1, textAlign = 1, contentWF = 100f, lineLeft = 10f, lineRight = 60f), 1e-4f)
        // Justified stays at 0
        assertEquals(0f, BakeTextLayoutMath.computeRtlLineDx(textDirection = 0, textAlign = 3, contentWF = 100f, lineLeft = 10f, lineRight = 60f), 1e-4f)
    }
}
