package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class BakeBoxGeometryTest {
    private sealed class PathOp {
        data class Move(val x: Float, val y: Float) : PathOp()
        data class Line(val x: Float, val y: Float) : PathOp()
        data class Cubic(
            val x1: Float, val y1: Float,
            val x2: Float, val y2: Float,
            val x: Float, val y: Float,
        ) : PathOp()
        data class Quad(val x1: Float, val y1: Float, val x: Float, val y: Float) : PathOp()
        data object Close : PathOp()
    }

    private fun recordPath(d: String): List<PathOp> {
        val ops = mutableListOf<PathOp>()
        BakeSvgPathParser.parse(d, object : BakeSvgPathSink {
            override fun moveTo(x: Float, y: Float) { ops += PathOp.Move(x, y) }
            override fun lineTo(x: Float, y: Float) { ops += PathOp.Line(x, y) }
            override fun cubicTo(x1: Float, y1: Float, x2: Float, y2: Float, x: Float, y: Float) {
                ops += PathOp.Cubic(x1, y1, x2, y2, x, y)
            }
            override fun quadTo(x1: Float, y1: Float, x: Float, y: Float) {
                ops += PathOp.Quad(x1, y1, x, y)
            }
            override fun close() { ops += PathOp.Close }
        })
        return ops
    }

    @Test
    fun decodeBorderStyleFlagsHandlesKindsSidesPaddingClipAndRing() {
        val defaultAll = decodeBorderStyleFlags(borderStyle = 0, borderWidthPx = 4f)
        assertEquals(0, defaultAll.borderStyleKind)
        assertEquals(0x0F, defaultAll.borderSidesMask)
        assertFalse(defaultAll.borderIsRing)
        assertFalse(defaultAll.paddingBoxClip)
        assertTrue(defaultAll.solidBorder)
        assertEquals(4f, defaultAll.leftWidth, 0f)
        assertEquals(4f, defaultAll.topWidth, 0f)
        assertEquals(4f, defaultAll.rightWidth, 0f)
        assertEquals(4f, defaultAll.bottomWidth, 0f)

        // Dashed (1), top+left sides (1 | 8 = 9 -> 0x90), padding-box clip (0x100)
        val dashedSubset = decodeBorderStyleFlags(borderStyle = 0x191, borderWidthPx = 3f)
        assertEquals(1, dashedSubset.borderStyleKind)
        assertEquals(9, dashedSubset.borderSidesMask)
        assertFalse(dashedSubset.borderIsRing)
        assertTrue(dashedSubset.paddingBoxClip)
        assertFalse(dashedSubset.solidBorder)
        assertEquals(3f, dashedSubset.leftWidth, 0f)
        assertEquals(3f, dashedSubset.topWidth, 0f)
        assertEquals(0f, dashedSubset.rightWidth, 0f)
        assertEquals(0f, dashedSubset.bottomWidth, 0f)

        // Padding-box clip requires sidesRaw != 0 and borderWidthPx > 0
        assertFalse(decodeBorderStyleFlags(borderStyle = 0x100, borderWidthPx = 4f).paddingBoxClip)
        assertFalse(decodeBorderStyleFlags(borderStyle = 0x1F0, borderWidthPx = 0f).paddingBoxClip)

        // Ring bit (0x200) takes precedence over padding-box clip bit (0x100)
        val ring = decodeBorderStyleFlags(borderStyle = 0x3F0, borderWidthPx = 2f)
        assertTrue(ring.borderIsRing)
        assertFalse(ring.paddingBoxClip)
    }

    @Test
    fun computeClampedRadiiClampsToHalfMinSideAndAppliesInset() {
        val radii = floatArrayOf(30f, 30f, 10f, 10f, 5f, 5f, 0f, 0f)
        val out = FloatArray(8)
        val res = computeClampedRadii(radii, w = 100f, h = 40f, inset = 4f, out = out)
        assertSame(out, res)
        // maxR = 40 * 0.5 - 4 = 16; radii - inset = [26, 26, 6, 6, 1, 1, -4, -4]
        assertArrayEquals(floatArrayOf(16f, 16f, 6f, 6f, 1f, 1f, 0f, 0f), res, 1e-5f)
    }

    @Test
    fun computePaddingBoxRadiiSubtractsAdjacentBordersAndClamps() {
        val radii = floatArrayOf(12f, 12f, 10f, 10f, 4f, 4f, 50f, 50f)
        // w=100, h=40 -> outer clamped to max 20: [12, 12, 10, 10, 4, 4, 20, 20]
        // sideWidths: left=2, top=6, right=8, bottom=10
        val inner = computePaddingBoxRadii(radii, w = 100f, h = 40f, sideWidths = floatArrayOf(2f, 6f, 8f, 10f))
        assertArrayEquals(
            floatArrayOf(
                10f, 6f,   // TL: x-l, y-t
                2f, 4f,    // TR: x-r, y-t
                0f, 0f,    // BR: max(0, 4-8), max(0, 4-10)
                18f, 10f,  // BL: x-l, y-b
            ),
            inner,
            1e-5f,
        )
    }

    @Test
    fun computeRingOuterRadiiExpandsRoundedCornersAndKeepsSharpCornersZero() {
        val inner = floatArrayOf(8f, 8f, 0f, 0f, 4f, 4f, 0f, 0f)
        val outer = computeRingOuterRadii(inner, borderWidthPx = 3f)
        assertArrayEquals(floatArrayOf(11f, 11f, 0f, 0f, 7f, 7f, 0f, 0f), outer, 1e-5f)
    }

    @Test
    fun hasUnequalBorderSidesDetectsDifferingPositiveWidthsOnly() {
        assertFalse(hasUnequalBorderSides(floatArrayOf(0f, 0f, 0f, 0f)))
        assertFalse(hasUnequalBorderSides(floatArrayOf(2f, 2f, 2f, 2f)))
        assertFalse(hasUnequalBorderSides(floatArrayOf(0f, 3f, 0f, 3f)))
        assertTrue(hasUnequalBorderSides(floatArrayOf(2f, 8f, 2f, 8f)))
        assertTrue(hasUnequalBorderSides(floatArrayOf(0f, 1f, 4f, 0f)))
    }

    @Test
    fun isCircleFillMatchesSquareToleranceAndRadiusThreshold() {
        assertTrue(isCircleFill(40f, 40f, 20f))
        assertTrue(isCircleFill(40f, 40f, 999f))
        assertTrue(isCircleFill(40f, 40.5f, 19.6f))
        assertFalse(isCircleFill(40f, 42f, 20f))
        assertFalse(isCircleFill(40f, 40f, 12f))
        assertFalse(isCircleFill(0f, 0f, 0f))
    }

    @Test
    fun computeShadowSpecHandlesAlphaModesAndBlurSigma() {
        // Transparent color -> inactive
        val zero = computeShadowSpec(0x00112233, 0f, 4f, 8f, 0.5f)
        assertFalse(zero.active)
        assertEquals(0, zero.effectiveAlpha)
        assertEquals(0f, zero.blurSigmaPx, 0f)

        // Opaque color scaled by opacity
        val opaque = computeShadowSpec(0xFF0F172A.toInt(), 0f, 6f, 12f, 0.25f)
        assertTrue(opaque.active)
        assertEquals(64, opaque.effectiveAlpha)
        assertEquals(0x400F172A, opaque.effectiveColorArgb)
        assertEquals(6f, opaque.blurSigmaPx, 1e-5f)

        // Pre-multiplied alpha matching opacity within 0.015 avoids double-multiplying
        val preAlpha = computeShadowSpec(0x40000000, 0f, 2f, 0.4f, 64f / 255f)
        assertTrue(preAlpha.active)
        assertEquals(64, preAlpha.effectiveAlpha)
        assertEquals(0.5f, preAlpha.blurSigmaPx, 1e-5f)

        // Distinct non-opaque alpha multiplies with opacity
        val combined = computeShadowSpec(0x80123456.toInt(), 3f, 0f, 0f, 0.25f)
        assertTrue(combined.active)
        assertEquals(32, combined.effectiveAlpha)
        assertEquals(0x20123456, combined.effectiveColorArgb)
        assertEquals(0f, combined.blurSigmaPx, 0f)

        // Zero radius and zero offset -> inactive even with alpha
        assertFalse(computeShadowSpec(0xFF000000.toInt(), 0f, 0f, 0f, 1f).active)
    }

    @Test
    fun computeBorderDashIntervalsMatchesDashedDottedAndSolid() {
        assertNull(computeBorderDashIntervals(0, 4f))
        assertNull(computeBorderDashIntervals(3, 4f))
        assertArrayEquals(floatArrayOf(12f, 8f), computeBorderDashIntervals(1, 4f), 1e-5f)
        assertArrayEquals(floatArrayOf(2f, 2f), computeBorderDashIntervals(1, 0.5f), 1e-5f)
        assertArrayEquals(floatArrayOf(4f, 6f), computeBorderDashIntervals(2, 4f), 1e-5f)
        assertArrayEquals(floatArrayOf(1f, 2f), computeBorderDashIntervals(2, 0.5f), 1e-5f)
    }

    @Test
    fun computeLinearGradientEndpointsMatchesCssAngles() {
        val toTop = computeLinearGradientEndpoints(0f, 100f, 200f)
        assertEquals(50f, toTop.x0, 1e-4f)
        assertEquals(200f, toTop.y0, 1e-4f)
        assertEquals(50f, toTop.x1, 1e-4f)
        assertEquals(0f, toTop.y1, 1e-4f)

        val toRight = computeLinearGradientEndpoints(90f, 100f, 200f)
        assertEquals(0f, toRight.x0, 1e-4f)
        assertEquals(100f, toRight.y0, 1e-4f)
        assertEquals(100f, toRight.x1, 1e-4f)
        assertEquals(100f, toRight.y1, 1e-4f)

        val toBottom = computeLinearGradientEndpoints(180f, 100f, 200f)
        assertEquals(50f, toBottom.x0, 1e-4f)
        assertEquals(0f, toBottom.y0, 1e-4f)
        assertEquals(50f, toBottom.x1, 1e-4f)
        assertEquals(200f, toBottom.y1, 1e-4f)

        val diag = computeLinearGradientEndpoints(45f, 100f, 100f)
        assertEquals(0f, diag.x0, 1e-3f)
        assertEquals(100f, diag.y0, 1e-3f)
        assertEquals(100f, diag.x1, 1e-3f)
        assertEquals(0f, diag.y1, 1e-3f)
    }

    @Test
    fun backgroundImageCacheKeyFormatsEmptyAndPresentComponents() {
        assertEquals("||hero.png", backgroundImageCacheKey(null, null, "hero.png"))
        assertEquals("assets/|/tmp/bundle|hero.png", backgroundImageCacheKey("assets/", "/tmp/bundle", "hero.png"))
    }

    @Test
    fun computeBackgroundImageLayoutCoversSizingModesPaddingBoxAndTiling() {
        // Cover: 200x100 box, 50x50 natural @ density=1 -> scale=4 -> 200x200 centered vertically (-50)
        val cover = computeBackgroundImageLayout(
            boxW = 200f, boxH = 100f,
            bitmapW = 50, bitmapH = 50,
            naturalWDp = 50f, naturalHDp = 50f,
            density = 1f,
            padL = 0f, padT = 0f, padR = 0f, padB = 0f,
            sizeMode = 1, repeatMode = 0,
            widthAuto = true, heightAuto = true,
            widthPct = 0f, widthPx = 0f, heightPct = 0f, heightPx = 0f,
            posXPct = 0.5f, posXPx = 0f, posYPct = 0.5f, posYPx = 0f,
        )
        assertNotNull(cover)
        assertEquals(200f, cover!!.drawW, 1e-4f)
        assertEquals(200f, cover.drawH, 1e-4f)
        assertEquals(4f, cover.scaleX, 1e-4f)
        assertEquals(0f, cover.originX, 1e-4f)
        assertEquals(-50f, cover.originY, 1e-4f)
        assertEquals(0, cover.colStart)
        assertEquals(0, cover.colEnd)

        // Contain with padding-box insets: box 220x120, 10px border all around -> pw=200, ph=100
        val contain = computeBackgroundImageLayout(
            boxW = 220f, boxH = 120f,
            bitmapW = 100, bitmapH = 50,
            naturalWDp = 100f, naturalHDp = 50f,
            density = 2f,
            padL = 10f, padT = 10f, padR = 10f, padB = 10f,
            sizeMode = 2, repeatMode = 0,
            widthAuto = true, heightAuto = true,
            widthPct = 0f, widthPx = 0f, heightPct = 0f, heightPx = 0f,
            posXPct = 0.5f, posXPx = 0f, posYPct = 0f, posYPx = 0f,
        )
        assertNotNull(contain)
        assertEquals(200f, contain!!.drawW, 1e-4f)
        assertEquals(100f, contain.drawH, 1e-4f)
        assertEquals(10f, contain.originX, 1e-4f)
        assertEquals(10f, contain.originY, 1e-4f)

        // Explicit width px + % with auto height preserves aspect ratio & repeat-xy tiles
        val tiled = computeBackgroundImageLayout(
            boxW = 100f, boxH = 80f,
            bitmapW = 20, bitmapH = 10,
            naturalWDp = 20f, naturalHDp = 10f,
            density = 2f,
            padL = 0f, padT = 0f, padR = 0f, padB = 0f,
            sizeMode = 0, repeatMode = 3,
            widthAuto = false, heightAuto = true,
            widthPct = 0.2f, widthPx = 10f, // 100*0.2 + 10*2 = 40px wide -> 20px tall
            heightPct = 0f, heightPx = 0f,
            posXPct = 0f, posXPx = 5f, // originX = 10px -> colStart = floor(-10/40) = -1, colEnd = floor(89.999/40) = 2
            posYPct = 0f, posYPx = 0f, // originY = 0px -> rowStart = 0, rowEnd = floor(79.999/20) = 3
        )
        assertNotNull(tiled)
        assertEquals(40f, tiled!!.drawW, 1e-4f)
        assertEquals(20f, tiled.drawH, 1e-4f)
        assertEquals(-1, tiled.colStart)
        assertEquals(2, tiled.colEnd)
        assertEquals(0, tiled.rowStart)
        assertEquals(3, tiled.rowEnd)

        // Auto width with explicit height preserves aspect ratio
        val autoW = computeBackgroundImageLayout(
            boxW = 100f, boxH = 100f,
            bitmapW = 40, bitmapH = 20,
            naturalWDp = 40f, naturalHDp = 20f,
            density = 1f,
            padL = 0f, padT = 0f, padR = 0f, padB = 0f,
            sizeMode = 0, repeatMode = 0,
            widthAuto = true, heightAuto = false,
            widthPct = 0f, widthPx = 0f, heightPct = 0.5f, heightPx = 0f,
            posXPct = 0f, posXPx = 0f, posYPct = 0f, posYPx = 0f,
        )
        assertEquals(100f, autoW!!.drawW, 1e-4f)
        assertEquals(50f, autoW.drawH, 1e-4f)

        // Zero padding-box or zero bitmap returns null
        assertNull(
            computeBackgroundImageLayout(
                boxW = 20f, boxH = 20f, bitmapW = 10, bitmapH = 10,
                naturalWDp = 10f, naturalHDp = 10f, density = 1f,
                padL = 10f, padT = 0f, padR = 10f, padB = 0f,
                sizeMode = 0, repeatMode = 0, widthAuto = true, heightAuto = true,
                widthPct = 0f, widthPx = 0f, heightPct = 0f, heightPx = 0f,
                posXPct = 0f, posXPx = 0f, posYPct = 0f, posYPx = 0f,
            ),
        )
    }

    @Test
    fun svgPathParserHandlesAllLineCurveAndImplicitCommands() {
        // M with implicit L, relative m with implicit l, H/h, V/v, Z
        val poly = recordPath("M10,20 30,40 H50 h-10 V10 v5 Z m1 2 3 4 z")
        assertEquals(
            listOf(
                PathOp.Move(10f, 20f),
                PathOp.Line(30f, 40f),
                PathOp.Line(50f, 40f),
                PathOp.Line(40f, 40f),
                PathOp.Line(40f, 10f),
                PathOp.Line(40f, 15f),
                PathOp.Close,
                PathOp.Move(11f, 22f), // relative to subpath start (10, 20) after Z
                PathOp.Line(14f, 26f),
                PathOp.Close,
            ),
            poly,
        )

        // C/c/S/s and Q/q/T/t smooth reflection + non-smooth fallback
        val curves = recordPath("M0 0 C1 2 3 4 5 6 S7 8 9 10 L12 12 s1 2 3 4 Q16 14 20 20 T28 20 q2-4 4 0 t4 0")
        assertEquals(
            listOf(
                PathOp.Move(0f, 0f),
                PathOp.Cubic(1f, 2f, 3f, 4f, 5f, 6f),
                PathOp.Cubic(7f, 8f, 7f, 8f, 9f, 10f), // reflected (3,4) across (5,6) = (7,8)
                PathOp.Line(12f, 12f),
                PathOp.Cubic(12f, 12f, 13f, 14f, 15f, 16f), // after L -> no reflection
                PathOp.Quad(16f, 14f, 20f, 20f),
                PathOp.Quad(24f, 26f, 28f, 20f), // reflected (16,14) across (20,20) = (24,26)
                PathOp.Quad(30f, 16f, 32f, 20f),
                PathOp.Quad(34f, 24f, 36f, 20f),
            ),
            curves,
        )
    }

    @Test
    fun svgPathParserHandlesArcsScientificNotationAndErrors() {
        // Semicircle arc from (0,10) to (20,10) with r=10 -> 2 cubic segments ending at (20,10)
        val semi = recordPath("M0 10 A10 10 0 0 1 20 10")
        assertEquals(3, semi.size)
        assertTrue(semi[1] is PathOp.Cubic)
        val last = semi[2] as PathOp.Cubic
        assertEquals(20f, last.x, 1e-3f)
        assertEquals(10f, last.y, 1e-3f)

        // Large-arc + negative sweep + relative 'a' + undersized radius scaling
        val largeArc = recordPath("M0 0 a5 5 30 1 0 20 0")
        assertTrue(largeArc.size >= 3)
        val end = largeArc.last() as PathOp.Cubic
        assertEquals(20f, end.x, 1e-2f)
        assertEquals(0f, end.y, 1e-2f)

        // Degenerate zero-radius arc emits Line, coincident endpoints emit nothing
        val deg = recordPath("M2 3 A0 5 0 0 1 8 9 A5 5 0 0 1 8 9")
        assertEquals(listOf(PathOp.Move(2f, 3f), PathOp.Line(8f, 9f)), deg)

        // Scientific notation and compact signs/decimals
        val sci = recordPath("M1e1-2.5E+1L+5e-1 .5l.25.25")
        assertEquals(
            listOf(PathOp.Move(10f, -25f), PathOp.Line(0.5f, 0.5f), PathOp.Line(0.75f, 0.75f)),
            sci,
        )

        assertThrows(IllegalArgumentException::class.java) { recordPath("10 20") }
        assertThrows(IllegalArgumentException::class.java) { recordPath("M0 0 X1 2") }
        assertThrows(IllegalArgumentException::class.java) { recordPath("M") }
    }

    @Test
    fun parseCssHexColorOrNullParsesShortLongArgbAndRejectsInvalid() {
        assertEquals(0xFFFF00AA.toInt(), parseCssHexColorOrNull(" #f0A "))
        assertEquals(0xFFFF3B30.toInt(), parseCssHexColorOrNull("#FF3B30"))
        assertEquals(0x80112233.toInt(), parseCssHexColorOrNull("#80112233"))
        assertNull(parseCssHexColorOrNull(null))
        assertNull(parseCssHexColorOrNull("   "))
        assertNull(parseCssHexColorOrNull("red"))
        assertNull(parseCssHexColorOrNull("#12345"))
        assertNull(parseCssHexColorOrNull("#GGGGGG"))
        assertNull(parseCssHexColorOrNull("#+12345"))
    }

    @Test
    fun parseHeaderActionSpecResolvesFallbacksDisabledAlphaAndBadges() {
        val defaultTint = 0xFF112233.toInt()
        val item = JSONObject(
            """{"id":"share","label":"Share","icon":"square.and.arrow.up","badge":"3","tintColor":"#00FF00","disabled":true}""",
        )
        val spec = parseHeaderActionSpec(item, defaultTint)
        assertEquals("share", spec.id)
        assertEquals("Share", spec.title)
        assertEquals("square.and.arrow.up", spec.systemImage)
        assertEquals("Share", spec.label)
        assertEquals("3", spec.badge)
        assertTrue(spec.disabled)
        assertEquals(0x6100FF00, spec.effectiveTint)

        val fallback = parseHeaderActionSpec(
            JSONObject("""{"id":"","systemImage":"gear","badge":"null","tintColor":"invalid"}"""),
            defaultTint,
        )
        assertEquals("gear", fallback.label)
        assertNull(fallback.badge)
        assertFalse(fallback.disabled)
        assertEquals(defaultTint, fallback.effectiveTint)
    }

    @Test
    fun computeHeaderBarStateComputesVisibilityTitleSubtitleAndItemsKey() {
        val visible = computeHeaderBarState(
            present = true,
            hidden = false,
            transparent = false,
            titleText = "",
            subtitleText = "Details",
            hostTitle = "Host Title",
            tintColorStr = "#FFFFFF",
            leftItems = JSONArray("""[{"id":"a"}]"""),
            rightItems = null,
        )
        assertTrue(visible.showHostBar)
        assertFalse(visible.needHide)
        assertEquals("Host Title", visible.effectiveTitle)
        assertEquals("Details", visible.effectiveSubtitle)
        assertEquals("""#FFFFFF|[{"id":"a"}]|""", visible.itemsKey)

        val hidden = computeHeaderBarState(
            present = true,
            hidden = true,
            transparent = false,
            titleText = "Screen",
            subtitleText = "null",
            hostTitle = "Host Title",
            tintColorStr = null,
            leftItems = null,
            rightItems = null,
        )
        assertFalse(hidden.showHostBar)
        assertTrue(hidden.needHide)
        assertEquals("Screen", hidden.effectiveTitle)
        assertNull(hidden.effectiveSubtitle)

        val absent = computeHeaderBarState(
            present = false,
            hidden = true,
            transparent = true,
            titleText = "Ignored",
            subtitleText = "",
            hostTitle = null,
            tintColorStr = null,
            leftItems = null,
            rightItems = null,
        )
        assertFalse(absent.showHostBar)
        assertFalse(absent.needHide)
        assertNull(absent.effectiveSubtitle)
        assertTrue(abs(visible.itemsKey.length - absent.itemsKey.length) > 0)
    }
}
