package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeSvgParserTest {

    @Test
    fun detectsSvgUrisAndBytes() {
        assertTrue(BakeSvgParser.isSvgUri("data:image/svg+xml,<svg/>"))
        assertTrue(BakeSvgParser.isSvgUri("https://example.com/icon.SVG?v=2#top"))
        assertFalse(BakeSvgParser.isSvgUri("https://example.com/photo.png"))

        assertTrue(BakeSvgParser.isSvgBytes("  <svg viewBox='0 0 10 10'></svg>".toByteArray()))
        assertTrue(BakeSvgParser.isSvgBytes(byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + "<?xml version='1.0'?><svg/>".toByteArray()))
        assertFalse(BakeSvgParser.isSvgBytes(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47)))
        assertFalse(BakeSvgParser.isSvgBytes(ByteArray(0)))
    }

    @Test
    fun substituteCurrentColorInjectsRootColorWithoutOverwritingExisting() {
        val opaque = BakeSvgParser.substituteCurrentColor("<svg viewBox=\"0 0 24 24\"><path fill=\"currentColor\"/></svg>", 0xFF112233.toInt())
        assertTrue(opaque.startsWith("<svg viewBox=\"0 0 24 24\" color=\"#112233\">"))

        val alpha = BakeSvgParser.substituteCurrentColor("<svg><path/></svg>", 0x80FF0000.toInt())
        assertTrue(alpha.contains("color=\"rgba(255,0,0,0.502)\""))

        val withExisting = "<svg color=\"red\"><path fill=\"currentColor\"/></svg>"
        assertEquals(withExisting, BakeSvgParser.substituteCurrentColor(withExisting, 0xFF00FF00.toInt()))

        val noSvgTag = BakeSvgParser.substituteCurrentColor("<path fill=\"currentColor\"/>", 0xFF00FF00.toInt())
        assertEquals("<path fill=\"#00FF00\"/>", noSvgTag)
    }

    @Test
    fun pointsBecomeCssPixelsBeforeRasterDensityIsApplied() {
        val svg = """<svg width="24px" height="18pt"></svg>"""
        assertEquals(24f to 24f, BakeSvgParser.parseSvgNaturalSize(svg))
        val dims = BakeSvgParser.computeSvgRasterDimensions(svg, 0, 0, density = 2f)
        assertEquals(48, dims.widthPx)
        assertEquals(48, dims.heightPx)
        assertEquals(10f to 5f, BakeSvgParser.parseSvgNaturalSize("""<svg width="7.5pt" height="5"></svg>"""))
        assertNull(BakeSvgParser.parseSvgDim("-2pt"))
        assertNull(BakeSvgParser.parseSvgDim("1e39pt"))
        assertNull(BakeSvgParser.parseSvgDim("12ptpx"))
    }

    @Test
    fun parsesNaturalSizeDimensionsAndRasterBounds() {
        assertEquals(24f to (128f / 3f), BakeSvgParser.parseSvgNaturalSize("<svg width=\"24px\" height=\"32pt\"></svg>"))
        assertEquals(100f to 50f, BakeSvgParser.parseSvgNaturalSize("<svg width=\"100%\" height=\"100%\" viewBox=\"0 0 100,50\"></svg>"))
        assertNull(BakeSvgParser.parseSvgNaturalSize("<svg></svg>"))
        assertNull(BakeSvgParser.parseSvgDim("50%"))
        assertEquals(18f, BakeSvgParser.parseSvgDim("18px")!!, 1e-4f)

        val dims = BakeSvgParser.computeSvgRasterDimensions("<svg viewBox=\"0 0 24 12\"></svg>", 0, 0, density = 2f)
        assertEquals(48, dims.widthPx)
        assertEquals(24, dims.heightPx)
        assertEquals(24f, dims.naturalWidthDp, 1e-4f)
        assertEquals(12f, dims.naturalHeightDp, 1e-4f)

        val explicit = BakeSvgParser.computeSvgRasterDimensions("<svg></svg>", 5000, 100, density = 2f)
        assertEquals(2048, explicit.widthPx)
        assertEquals(100, explicit.heightPx)
    }

    @Test
    fun percentDecodeUtf8HandlesMultiByteAndMalformedEscapes() {
        assertEquals("<svg width=\"10\">✓</svg>", BakeSvgParser.percentDecodeUtf8("%3Csvg%20width%3D%2210%22%3E%E2%9C%93%3C%2Fsvg%3E"))
        assertEquals("100%ZZ", BakeSvgParser.percentDecodeUtf8("100%ZZ"))
    }

    @Test
    fun parseVectorColorAndOpacityArithmetic() {
        assertEquals(BakeSvgParser.COLOR_NONE, BakeSvgParser.parseVectorColor("none", 0, false))
        assertEquals(0xFF123456L, BakeSvgParser.parseVectorColor("#123456", 0, false))
        assertEquals(0xFFAA5500L, BakeSvgParser.parseVectorColor("#a50", 0, false))
        assertEquals(0xFF0000FFL, BakeSvgParser.parseVectorColor("currentColor", 0xFF0000FF.toInt(), true))
        assertEquals(0xFF000000L, BakeSvgParser.parseVectorColor("currentColor", 0, false))
        assertEquals(0xFFFF0000L, BakeSvgParser.parseVectorColor("red", 0, false) { if (it == "red") 0xFFFF0000.toInt() else null })
        assertEquals(BakeSvgParser.COLOR_UNSUPPORTED, BakeSvgParser.parseVectorColor("url(#grad)", 0, false))

        val halfAlpha = BakeSvgParser.applyOpacityToArgb(0xFFFF0000L, 0.5f)
        assertEquals(128, (halfAlpha ushr 24) and 0xFF)
        assertEquals(0xFF0000, halfAlpha and 0x00FFFFFF)
    }

    @Test
    fun parseSimpleSvgPolylineParsesValidShapesAndRejectsComplexFeatures() {
        val polylineXml = """
            <svg viewBox="0 0 100 50">
              <polyline points="0,10 50,40 100,5" fill="none" stroke="#112233" stroke-width="2" stroke-linecap="round" stroke-linejoin="bevel" stroke-opacity="0.5"/>
            </svg>
        """.trimIndent()
        val parsed = BakeSvgParser.parseSimpleSvgPolyline(polylineXml, 0, false)
        assertNotNull(parsed)
        assertFalse(parsed!!.closed)
        assertFalse(parsed.hasFill)
        assertTrue(parsed.hasStroke)
        assertEquals(6, parsed.points.size)
        assertEquals(2f, parsed.strokeWidth, 1e-4f)
        assertEquals(BakeSvgCap.ROUND, parsed.cap)
        assertEquals(BakeSvgJoin.BEVEL, parsed.join)
        assertEquals(128, (parsed.strokeArgb ushr 24) and 0xFF)

        val polygonXml = "<svg width=\"20\" height=\"20\"><polygon points=\"0,0 20,0 10,20\" fill=\"#0f0\"></polygon></svg>"
        val poly = BakeSvgParser.parseSimpleSvgPolyline(polygonXml, 0, false)
        assertNotNull(poly)
        assertTrue(poly!!.closed)
        assertTrue(poly.hasFill)
        assertEquals(0xFF00FF00.toInt(), poly.fillArgb)

        // Unsupported features fall back to null
        assertNull(BakeSvgParser.parseSimpleSvgPolyline("<svg viewBox=\"0 0 10 10\"><polyline points=\"0,0 10,10\" stroke-dasharray=\"2 2\"/></svg>", 0, false))
        assertNull(BakeSvgParser.parseSimpleSvgPolyline("<svg viewBox=\"0 0 10 10\"><polyline points=\"0,0 10\"/></svg>", 0, false))
        assertNull(BakeSvgParser.parseSimpleSvgPolyline("<svg viewBox=\"0 0 10 10\"><path d=\"M0 0 L10 10\"/></svg>", 0, false))
    }

    @Test
    fun computeViewBoxFitTransformCentersUniformly() {
        val fit = BakeSvgParser.computeViewBoxFitTransform(
            viewportW = 200f, viewportH = 100f,
            vbX = 10f, vbY = 20f, vbW = 50f, vbH = 50f,
        )
        assertEquals(2f, fit.scale, 1e-4f)
        // (200 - 100) * 0.5 - 10 * 2 = 30
        assertEquals(30f, fit.tx, 1e-4f)
        // (100 - 100) * 0.5 - 20 * 2 = -40
        assertEquals(-40f, fit.ty, 1e-4f)
    }
}
