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
    fun applyingBorderStyleResetsSidesPaddingClipAndRing() {
        val box = BakeBoxVisual()
        fun apply(style: Int, width: Float) {
            box.applyVisual(0, 0f, 0f, 0f, 0f, width, -1, style, false)
        }
        apply(0, 4f)
        assertEquals(0, box.borderStyleKind)
        assertEquals(0x0F, box.borderSidesMask)
        assertFalse(box.borderIsRing)
        assertFalse(box.paddingBoxClip)
        assertArrayEquals(floatArrayOf(4f, 4f, 4f, 4f), box.paddingBoxInsets(), 0f)

        // Dashed top and left sides with padding-box clipping.
        apply(0x191, 3f)
        assertEquals(1, box.borderStyleKind)
        assertEquals(9, box.borderSidesMask)
        assertFalse(box.borderIsRing)
        assertTrue(box.paddingBoxClip)
        assertArrayEquals(floatArrayOf(3f, 3f, 0f, 0f), box.paddingBoxInsets(), 0f)

        // Core clears the padding bit for zero widths and spread rings.
        apply(0, 0f)
        assertFalse(box.paddingBoxClip)
        apply(0x2F0, 2f)
        assertTrue(box.borderIsRing)
        assertFalse(box.paddingBoxClip)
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
