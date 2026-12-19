package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [33])
class BakeMaskLogicTest {
    @Test
    fun computeMaskLayout_handlesContainCoverAndRepeat() {
        val contain = computeMaskLayout(
            boxW = 48f, boxH = 48f,
            bitmapW = 24, bitmapH = 12,
            naturalWDp = 24f, naturalHDp = 12f,
            density = 1f,
            sizeMode = 2, repeatMode = 0,
            widthAuto = true, heightAuto = true,
            widthPct = 0f, widthPx = 0f, heightPct = 0f, heightPx = 0f,
            posXPct = 0.5f, posXPx = 0f, posYPct = 0.5f, posYPx = 0f,
        )
        assertNotNull(contain)
        assertEquals(48f, contain!!.drawW, 0.01f)
        assertEquals(24f, contain.drawH, 0.01f)
        assertEquals(0f, contain.originX, 0.01f)
        assertEquals(12f, contain.originY, 0.01f)
        assertEquals(0, contain.colStart)
        assertEquals(0, contain.colEnd)

        val repeat = computeMaskLayout(
            boxW = 48f, boxH = 48f,
            bitmapW = 12, bitmapH = 12,
            naturalWDp = 12f, naturalHDp = 12f,
            density = 1f,
            sizeMode = 0, repeatMode = 3,
            widthAuto = false, heightAuto = false,
            widthPct = 0f, widthPx = 24f, heightPct = 0f, heightPx = 24f,
            posXPct = 0f, posXPx = 0f, posYPct = 0f, posYPx = 0f,
        )
        assertNotNull(repeat)
        assertEquals(0, repeat!!.colStart)
        assertEquals(1, repeat.colEnd)
        assertEquals(0, repeat.rowStart)
        assertEquals(1, repeat.rowEnd)

        assertNull(
            computeMaskLayout(
                boxW = 0f, boxH = 48f, bitmapW = 12, bitmapH = 12,
                naturalWDp = 12f, naturalHDp = 12f, density = 1f,
                sizeMode = 2, repeatMode = 0, widthAuto = true, heightAuto = true,
                widthPct = 0f, widthPx = 0f, heightPct = 0f, heightPx = 0f,
                posXPct = 0f, posXPx = 0f, posYPct = 0f, posYPx = 0f,
            ),
        )
    }

    @Test
    fun luminanceConversion_mapsBlackToZeroAndWhiteToFullAlpha() {
        assertEquals(0, luminanceAlphaOfArgb(Color.argb(255, 0, 0, 0)))
        assertEquals(255, luminanceAlphaOfArgb(Color.argb(255, 255, 255, 255)))
        assertEquals(128, luminanceAlphaOfArgb(Color.argb(128, 255, 255, 255)))

        val rgba = byteArrayOf(
            0, 0, 0, 255.toByte(),
            255.toByte(), 255.toByte(), 255.toByte(), 255.toByte(),
        )
        val lum = straightRgbaToMaskArgb(rgba, 2, useLuminance = true)
        assertEquals(0, (lum[0] ushr 24) and 0xFF)
        assertEquals(255, (lum[1] ushr 24) and 0xFF)
        val alp = straightRgbaToMaskArgb(rgba, 2, useLuminance = false)
        assertEquals(255, (alp[0] ushr 24) and 0xFF)
        assertEquals(255, (alp[1] ushr 24) and 0xFF)
    }

    @Test
    fun bakeView_masksBackgroundAndRetintsDynamically() {
        val ctx = RuntimeEnvironment.getApplication()
        val view = BakeView(ctx)
        view.applyFrame(0, 0, 48, 48)
        view.applyVisual(
            bgArgb = 0xFF2563EB.toInt(),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )

        // Circle mask bitmap: opaque circle in center, transparent corners.
        val circleMask = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val mc = Canvas(circleMask)
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK }
        mc.drawCircle(24f, 24f, 18f, p)

        val drawer = BakeMaskDrawer()
        drawer.applyBitmapForTest(circleMask, 48f, 48f)
        view.maskDrawer = drawer
        view.setWillNotDraw(false)

        val out1 = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val c1 = Canvas(out1)
        c1.drawColor(Color.WHITE)
        view.draw(c1)
        assertEquals(0xFF2563EB.toInt(), out1.getPixel(24, 24))
        assertEquals(Color.WHITE, out1.getPixel(1, 1))

        // Dynamically re-tint to rose #e11d48.
        view.applyVisual(
            bgArgb = 0xFFE11D48.toInt(),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        val out2 = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val c2 = Canvas(out2)
        c2.drawColor(Color.WHITE)
        view.draw(c2)
        assertEquals(0xFFE11D48.toInt(), out2.getPixel(24, 24))
        assertEquals(Color.WHITE, out2.getPixel(1, 1))

        // Clearing mask restores full solid rose box including corner.
        view.clearMask()
        val out3 = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val c3 = Canvas(out3)
        c3.drawColor(Color.WHITE)
        view.draw(c3)
        assertEquals(0xFFE11D48.toInt(), out3.getPixel(1, 1))
    }

    @Test
    fun bakeText_masksSpanBackgroundTextAndHostDispatch() {
        val ctx = RuntimeEnvironment.getApplication()
        val span = BakeText(ctx)
        span.applyFrame(0, 0, 48, 48)
        span.applyVisual(
            bgArgb = 0xFF2563EB.toInt(),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )

        val circleMask = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val mc = Canvas(circleMask)
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK }
        mc.drawCircle(24f, 24f, 18f, p)

        val drawer = BakeMaskDrawer()
        drawer.applyBitmapForTest(circleMask, 48f, 48f)
        span.maskDrawer = drawer

        // Empty <span> icon: center is tinted blue, corner outside circle mask remains white.
        val out1 = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val c1 = Canvas(out1)
        c1.drawColor(Color.WHITE)
        span.draw(c1)
        assertEquals(0xFF2563EB.toInt(), out1.getPixel(24, 24))
        assertEquals(Color.WHITE, out1.getPixel(1, 1))

        // Dynamic re-tint to rose #e11d48 preserves masked shape.
        span.applyVisual(
            bgArgb = 0xFFE11D48.toInt(),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        val out2 = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val c2 = Canvas(out2)
        c2.drawColor(Color.WHITE)
        span.draw(c2)
        assertEquals(0xFFE11D48.toInt(), out2.getPixel(24, 24))
        assertEquals(Color.WHITE, out2.getPixel(1, 1))

        // Text-bearing <span>: glyphs outside the circle mask are also clipped.
        span.applyText(
            str = "MMMM",
            argb = Color.BLACK,
            fontSizePx = 28f,
            weight = 700,
            maxLines = 1,
            textAlign = 0,
        )
        val outText = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val cText = Canvas(outText)
        cText.drawColor(Color.WHITE)
        span.draw(cText)
        assertEquals(Color.WHITE, outText.getPixel(1, 1))

        // Clearing via host clearMaskImpl restores unmasked solid rectangle.
        clearMaskImpl(span)
        assertNull(span.maskDrawer)
        val out3 = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val c3 = Canvas(out3)
        c3.drawColor(Color.WHITE)
        span.draw(c3)
        assertEquals(0xFFE11D48.toInt(), out3.getPixel(1, 1))

        // Applying a gradient mask through host applyMaskImpl activates BakeText's maskDrawer.
        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val grad = java.nio.ByteBuffer.allocateDirect(4 * 4)
        // 2x2 mask: top-left transparent (0), other three opaque (255).
        grad.put(byteArrayOf(
            0, 0, 0, 0,
            0, 0, 0, 255.toByte(),
            0, 0, 0, 255.toByte(),
            0, 0, 0, 255.toByte(),
        ))
        grad.flip()
        host.applyMaskImpl(
            view = span,
            url = "",
            sizeMode = 0,
            repeatMode = 0,
            widthAuto = false,
            heightAuto = false,
            widthPct = 1f,
            widthPx = 0f,
            heightPct = 1f,
            heightPx = 0f,
            posXPct = 0f,
            posXPx = 0f,
            posYPct = 0f,
            posYPx = 0f,
            maskMode = 0,
            gradWidth = 2,
            gradHeight = 2,
            gradRgba = grad,
        )
        assertNotNull(span.maskDrawer)
        val outHost = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
        val cHost = Canvas(outHost)
        cHost.drawColor(Color.WHITE)
        span.draw(cHost)
        assertEquals(Color.WHITE, outHost.getPixel(1, 1))
        assertEquals(0xFFE11D48.toInt(), outHost.getPixel(46, 46))
    }
}
