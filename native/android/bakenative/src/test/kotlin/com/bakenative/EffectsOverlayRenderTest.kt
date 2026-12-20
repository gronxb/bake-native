package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.nio.ByteBuffer

/** Box effects and alpha compositing across Android API 29, 30 and 34. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 30, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EffectsOverlayRenderTest {
    private fun premulRgbaBuffer(
        width: Int,
        height: Int,
        fill: (x: Int, y: Int) -> IntArray,
    ): ByteBuffer {
        val buf = ByteBuffer.allocateDirect(width * height * 4)
        for (y in 0 until height) {
            for (x in 0 until width) {
                val rgba = fill(x, y)
                buf.put(rgba[0].toByte())
                buf.put(rgba[1].toByte())
                buf.put(rgba[2].toByte())
                buf.put(rgba[3].toByte())
            }
        }
        buf.rewind()
        return buf
    }

    @Test
    fun visualUpdatesRetintTheEntireBoxForViewsAndText() {
        val ctx = RuntimeEnvironment.getApplication()
        for (target in listOf(BakeView(ctx), BakeText(ctx))) {
            val view = target as BakeFramedView
            view.applyFrame(0, 0, 30, 20)
            for (color in listOf(Color.BLUE, Color.RED)) {
                view.applyVisual(color, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
                val bitmap = Bitmap.createBitmap(30, 20, Bitmap.Config.ARGB_8888)
                target.draw(Canvas(bitmap))
                assertEquals(color, bitmap.getPixel(0, 0))
                assertEquals(color, bitmap.getPixel(15, 10))
                assertEquals(color, bitmap.getPixel(29, 19))
            }
        }
    }

    @Test
    fun transparentBoxOverlayRetiresWithoutHidingOverflowingChildren() {
        val ctx = RuntimeEnvironment.getApplication()
        val parent = BakeView(ctx).apply { applyFrame(0, 0, 40, 20) }
        val box = BakeView(ctx).apply { applyFrame(0, 0, 20, 20) }
        val child = BakeView(ctx).apply {
            applyFrame(10, 0, 30, 20)
            applyVisual(Color.GREEN, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        }
        parent.addView(box)
        box.addView(child)
        box.applyEffectsBitmap(0f, 0f, 0f, 0f, 20, 20, ByteBuffer.allocateDirect(1600))
        for (active in listOf(true, false)) {
            assertEquals(active, box.isTransitionGroup)
            assertEquals(!active, box.willNotDraw())
            val bitmap = Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888)
            parent.draw(Canvas(bitmap))
            assertEquals(Color.GREEN, bitmap.getPixel(15, 10))
            assertEquals(Color.GREEN, bitmap.getPixel(25, 10))
            box.clearEffectsBitmap()
        }
    }

    @Test
    fun boxShadowOverlayPaintsOutsideViewBoundsAndBehindChildren() {
        val ctx = RuntimeEnvironment.getApplication()
        val parent = BakeView(ctx)
        parent.applyVisual(
            bgArgb = Color.WHITE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        parent.applyFrame(0, 0, 120, 120)

        val tile = BakeView(ctx)
        tile.applyVisual(
            bgArgb = Color.RED,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        // Frame: [30..70) x [30..70) (40x40). Outsets: L=8, T=8, R=12, B=14 -> bitmap 60x62.
        tile.applyFrame(30, 30, 70, 70)

        // A child paints above the box overlay.
        val child = BakeView(ctx)
        child.applyVisual(
            bgArgb = Color.GREEN,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        child.applyFrame(10, 10, 30, 30)
        tile.addView(child)
        parent.addView(tile)

        // Use R==B symmetric colors in raw premultiplied buffers so assertions are independent of
        // host Skia's kN32_SkColorType byte order (RGBA on Android/macOS vs BGRA on Linux/Windows
        // Robolectric native runtime).
        val w = 60
        val h = 62
        val rgba = premulRgbaBuffer(w, h) { x, y ->
            when {
                // Soft magenta halo in left outset [0..8)
                x in 2..7 && y in 12..46 -> intArrayOf(120, 0, 120, 160)
                // Offset dark drop-shadow in bottom outset [48..60)
                x in 12..54 && y in 49..58 -> intArrayOf(0, 0, 0, 140)
                // Rasterized core box (opaque magenta, distinct from red tile and green child)
                x in 8..47 && y in 8..47 -> intArrayOf(220, 0, 220, 255)
                else -> intArrayOf(0, 0, 0, 0)
            }
        }
        tile.applyEffectsBitmap(
            outsetLeftPx = 8f,
            outsetTopPx = 8f,
            outsetRightPx = 12f,
            outsetBottomPx = 14f,
            widthPx = w,
            heightPx = h,
            rgba = rgba,
        )

        val out = Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        parent.draw(Canvas(out))

        // Left blur halo at parent x = 30 - 8 + 4 = 26 (outside tile's left edge x=30).
        val leftHalo = out.getPixel(26, 48)
        assertTrue(
            "expected blur outset pixel outside left edge (x=26), got #${Integer.toHexString(leftHalo)}",
            Color.green(leftHalo) < 160 && Color.red(leftHalo) > Color.green(leftHalo) && Color.blue(leftHalo) > Color.green(leftHalo),
        )

        // Bottom drop-shadow at parent y = 30 - 8 + 52 = 74 (outside tile's bottom edge y=70).
        val bottomShadow = out.getPixel(50, 74)
        assertTrue(
            "expected drop-shadow outset pixel below bottom edge (y=74), got #${Integer.toHexString(bottomShadow)}",
            Color.red(bottomShadow) < 180 && Color.green(bottomShadow) < 180 && Color.blue(bottomShadow) < 180,
        )

        assertEquals(Color.rgb(220, 0, 220), out.getPixel(35, 35))
        assertEquals(Color.GREEN, out.getPixel(50, 50))

        // Clearing the effects overlay restores the red tile and green child.
        tile.clearEffectsBitmap()
        val restored = Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)
        restored.eraseColor(Color.WHITE)
        parent.draw(Canvas(restored))
        val restoredCenter = restored.getPixel(50, 50)
        assertTrue(
            "expected green child after clearEffectsBitmap, got #${Integer.toHexString(restoredCenter)}",
            Color.green(restoredCenter) > 200 && Color.red(restoredCenter) < 40 && Color.blue(restoredCenter) < 40,
        )
        assertEquals(Color.RED, restored.getPixel(35, 35))
        assertEquals(Color.WHITE, restored.getPixel(26, 48))
        assertEquals(Color.WHITE, restored.getPixel(50, 74))
    }

    @Test
    fun groupAlphaPreservesEffectsOutsetsWithoutClipping() {
        val ctx = RuntimeEnvironment.getApplication()
        val parent = BakeView(ctx)
        parent.applyVisual(
            bgArgb = Color.WHITE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        parent.applyFrame(0, 0, 100, 100)

        val box = BakeView(ctx)
        box.applyVisual(
            bgArgb = Color.BLACK,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0.5f, overflowClip = true, elevationPx = 0f,
        )
        box.applyFrame(25, 25, 65, 65)
        parent.addView(box)

        val w = 56
        val h = 56
        val rgba = premulRgbaBuffer(w, h) { _, _ -> intArrayOf(0, 0, 0, 255) }
        box.applyEffectsBitmap(
            outsetLeftPx = 8f,
            outsetTopPx = 8f,
            outsetRightPx = 8f,
            outsetBottomPx = 8f,
            widthPx = w,
            heightPx = h,
            rgba = rgba,
        )

        val out = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        parent.draw(Canvas(out))

        // Outset at (20, 45) is outside box frame [25..65) and must be darkened at ~50% alpha, not clipped.
        val outsetPx = out.getPixel(20, 45)
        val r = Color.red(outsetPx)
        assertTrue(
            "expected ~50% gray outset pixel at (20, 45) under group alpha, got r=$r (#${Integer.toHexString(outsetPx)})",
            r in 80..180,
        )
    }

    @Test
    fun scrollAndTextViewsSupportEffectsOverlayAndRejectMalformedBuffers() {
        val ctx = RuntimeEnvironment.getApplication()
        val scroll = BakeScroll(ctx)
        scroll.applyFrame(0, 0, 40, 40)
        val rgba = premulRgbaBuffer(44, 44) { _, _ -> intArrayOf(10, 20, 30, 255) }
        scroll.applyEffectsBitmap(2f, 2f, 2f, 2f, 44, 44, rgba)
        assertTrue(scroll.effectsOverlay?.isActive == true)
        scroll.clearEffectsBitmap()
        assertFalse(scroll.effectsOverlay?.isActive == true)

        val text = BakeText(ctx)
        text.applyFrame(0, 0, 40, 20)
        val textBuf = premulRgbaBuffer(44, 24) { _, _ -> intArrayOf(0, 0, 0, 180) }
        text.applyEffectsBitmap(2f, 2f, 2f, 2f, 44, 24, textBuf)
        assertTrue(text.effectsOverlay?.isActive == true)

        // Undersized / truncated-limit / zero-dimension buffers must fail closed without throwing.
        val tiny = ByteBuffer.allocateDirect(4)
        text.applyEffectsBitmap(2f, 2f, 2f, 2f, 44, 24, tiny)
        assertFalse(text.effectsOverlay?.isActive == true)

        val truncatedLimit = ByteBuffer.allocateDirect(44 * 24 * 4)
        truncatedLimit.limit(16)
        text.applyEffectsBitmap(2f, 2f, 2f, 2f, 44, 24, truncatedLimit)
        assertFalse(text.effectsOverlay?.isActive == true)

        scroll.applyEffectsBitmap(0f, 0f, 0f, 0f, 0, 10, tiny)
        assertFalse(scroll.effectsOverlay?.isActive == true)
    }

    @Test
    fun scrolledBakeScrollWithGroupAlphaPreservesViewportAndBottomOutset() {
        val ctx = RuntimeEnvironment.getApplication()
        val parent = BakeView(ctx)
        parent.applyVisual(
            bgArgb = Color.WHITE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        parent.applyFrame(0, 0, 120, 120)

        val scroll = BakeScroll(ctx)
        scroll.applyVisual(
            bgArgb = Color.BLACK,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0.5f, overflowClip = true, elevationPx = 0f,
        )
        scroll.applyFrame(20, 20, 70, 70) // 50x50 viewport
        scroll.scrollTo(0, 80) // scrolled past viewport height (80 > 50 + outset)
        parent.addView(scroll)

        // Overlay 66x66 with 8px outset on all sides
        val rgba = premulRgbaBuffer(66, 66) { _, _ -> intArrayOf(0, 0, 0, 255) }
        scroll.applyEffectsBitmap(8f, 8f, 8f, 8f, 66, 66, rgba)

        val out = Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        parent.draw(Canvas(out))

        // Inside viewport center (45, 45) and bottom outset (45, 74) must both be darkened (~50% alpha).
        val centerR = Color.red(out.getPixel(45, 45))
        val outsetR = Color.red(out.getPixel(45, 74))
        assertTrue("expected scrolled BakeScroll viewport darkened, got r=$centerR", centerR in 80..180)
        assertTrue("expected scrolled BakeScroll bottom outset darkened, got r=$outsetR", outsetR in 80..180)
    }

    @Test
    fun bakeTextWithGroupAlphaPreservesEffectsOutsetsWithoutClipping() {
        val ctx = RuntimeEnvironment.getApplication()
        val parent = BakeView(ctx)
        parent.applyVisual(
            bgArgb = Color.WHITE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        parent.applyFrame(0, 0, 100, 100)

        val text = BakeText(ctx)
        text.applyVisual(
            bgArgb = Color.BLACK,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0.5f, overflowClip = false, elevationPx = 0f,
        )
        text.applyFrame(25, 25, 65, 55) // 40x30
        parent.addView(text)

        val rgba = premulRgbaBuffer(56, 46) { _, _ -> intArrayOf(0, 0, 0, 255) }
        text.applyEffectsBitmap(8f, 8f, 8f, 8f, 56, 46, rgba)

        val out = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        parent.draw(Canvas(out))

        // Outset outside left edge of BakeText at (20, 40) must be darkened at ~50% alpha, not clipped.
        val r = Color.red(out.getPixel(20, 40))
        assertTrue("expected ~50% gray outset pixel outside BakeText, got r=$r", r in 80..180)
    }
}
