package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SvgImageRenderTest {

    @Test
    fun cachedSvgImageAppliesDrawableWhenFrameAlreadyMatchesRasterSize() {
        val ctx = RuntimeEnvironment.getApplication()
        val img = BakeImageView(ctx)
        img.applyFrame(0, 0, 24, 24)

        val src = "data:image/svg+xml,<svg viewBox='0 0 24 24'><rect width='24' height='24' fill='red'/></svg>"
        val cacheKey = "||$src"
        val bmp = Bitmap.createBitmap(24, 24, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        BakeImageLoader.bitmapCache.put(cacheKey, bmp)
        BakeImageLoader.svgXmlCache.put(cacheKey, "<svg viewBox='0 0 24 24'><rect width='24' height='24' fill='red'/></svg>")
        BakeImageLoader.naturalSizeCache[cacheKey] = 24f to 24f

        img.applySource(src, 0)
        assertNotNull("SVG <img> must attach its rasterized drawable even when frame already matches", img.drawable)

        val out = Bitmap.createBitmap(24, 24, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        img.draw(Canvas(out))
        assertEquals(Color.RED, out.getPixel(12, 12))
    }
}
