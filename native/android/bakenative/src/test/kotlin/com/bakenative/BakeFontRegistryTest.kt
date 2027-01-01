package com.bakenative

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class BakeFontRegistryTest {
    @get:Rule val core = CoreFontAnswers()

    private fun textShadowSpecsEqual(a: List<BakeTextShadow>, b: List<BakeTextShadow>): Boolean {
        if (a.size != b.size) return false
        for (i in a.indices) {
            val sa = a[i]
            val sb = b[i]
            if (sa.colorArgb != sb.colorArgb ||
                abs(sa.dxPx - sb.dxPx) > 1e-4f ||
                abs(sa.dyPx - sb.dyPx) > 1e-4f ||
                abs(sa.blurPx - sb.blurPx) > 1e-4f
            ) {
                return false
            }
        }
        return true
    }

    private fun fakeRule(
        family: String,
        wMin: Int,
        wMax: Int = wMin,
        italic: Boolean = false,
        ranges: List<IntRange> = emptyList(),
    ) = BakeFontFaceRule(
        family = family,
        familyLower = family.lowercase(),
        weightMin = wMin,
        weightMax = wMax,
        italic = italic,
        unicodeRanges = ranges,
        file = null,
        assetPath = "fonts/fake-$wMin.ttf",
        assets = null,
        isVariable = wMin < wMax,
    )

    @Test
    fun parseCssWeightRangeHandlesSingleRangeAndKeywords() {
        assertEquals(400 to 400, parseCssWeightRange("400"))
        assertEquals(700 to 700, parseCssWeightRange("bold"))
        assertEquals(100 to 900, parseCssWeightRange("100 900"))
        assertEquals(1 to 1000, parseCssWeightRange("1000 1"))
        assertEquals(400 to 400, parseCssWeightRange(""))
    }

    @Test
    fun parseCssUnicodeRangesHandlesSingleRangeAndWildcard() {
        val ranges = parseCssUnicodeRanges(
            "font-family: \"Bake Face Mixed\"; unicode-range: U+0-7F, U+30-39, U+4??, U+00A0;",
        )
        assertEquals(4, ranges.size)
        assertEquals(0x00..0x7F, ranges[0])
        assertEquals(0x30..0x39, ranges[1])
        assertEquals(0x400..0x4FF, ranges[2])
        assertEquals(0xA0..0xA0, ranges[3])
    }

    @Test
    fun appFontsTakeTheFaceOfTheCoreRule() {
        val regular = fakeRule("Bake Face", 400)
        val bold = fakeRule("Bake Face", 700)
        val rules = listOf(regular, bold)
        fun drawn(weight: Int) = rules[BakeFontMatch.chain(rules, listOf("bake face"), weight, false).first()]

        assertEquals(regular, drawn(400))
        assertEquals(regular, drawn(500))
        assertEquals(bold, drawn(600))
        assertEquals(bold, drawn(700))
        assertEquals(bold, drawn(800))
        assertEquals(regular, drawn(300))
    }

    @Test
    fun parseCssFamilyListStripsQuotesAndWhitespace() {
        assertEquals(
            listOf("Not Declared", "Bake Face", "sans-serif"),
            parseCssFamilyList("\"Not Declared\", 'Bake Face', sans-serif"),
        )
    }

    @Test
    fun parseBakeTextShadowsScalesByDensityAndPreservesOrder() {
        val shadows = parseBakeTextShadows("2.000,2.000,3.000,2147483648;-1.000,-1.000,0.000,4294286859", 2.0f)
        assertEquals(2, shadows.size)
        assertEquals(4f, shadows[0].dxPx, 0.001f)
        assertEquals(4f, shadows[0].dyPx, 0.001f)
        assertEquals(6f, shadows[0].blurPx, 0.001f)
        assertEquals(0x80000000.toInt(), shadows[0].colorArgb)
        assertEquals(-2f, shadows[1].dxPx, 0.001f)
        assertEquals(-2f, shadows[1].dyPx, 0.001f)
        assertEquals(0f, shadows[1].blurPx, 0.001f)
        assertEquals(0xFFF59E0B.toInt(), shadows[1].colorArgb)
        assertTrue(textShadowSpecsEqual(shadows, shadows.toList()))
    }

    @Test
    fun parseBakeTextShadowsReadsWhichLayersHaveTheColorOfTheText() {
        val shadows = parseBakeTextShadows("1,2,3,c1;1,2,3,c0.5;1,2,3,4278255360;1,2,3,cx", 1.0f)
        assertEquals(listOf(true, true, false), shadows.map { it.followsText })
        assertEquals(
            listOf(0x80FF0000.toInt(), 0x40FF0000, 0xFF00FF00.toInt()),
            shadows.map { it.colorOn(0x80FF0000.toInt()) },
        )
    }

    @Test
    fun fontFaceRuleCoversCodePointsRespectsUnicodeRanges() {
        val digits = fakeRule("Bake Face Mixed", 700, ranges = listOf(0x30..0x39))
        assertTrue(digits.coversCodePoint('5'.code))
        assertTrue(!digits.coversCodePoint('A'.code))
        val unrestricted = fakeRule("Bake Face", 400)
        assertNotNull(unrestricted)
        assertTrue(unrestricted.coversCodePoint('A'.code))
    }
}
