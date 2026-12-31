package com.bakenative

import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.view.View
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

// The host JVM has no Rust rasterizer. Record the XML and pixel size the real view requests.
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowSvgRasterizer {
    companion object {
        var lastRequest: Triple<String, Int, Int>? = null

        @JvmStatic
        @Implementation
        fun nativeRasterizeSvgImage(
            xml: String, width: Int, height: Int, cssWidth: Float, cssHeight: Float, color: Int,
        ): ByteArray {
            lastRequest = Triple(xml, width, height)
            return ByteArray(width * height * 4)
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowSvgRasterizer::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeBitmapCacheTest {
    private val cache = BakeImageLoader.bitmapCache
    private fun bitmap(side: Int) = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)

    @Before
    @After
    fun clear() {
        cache.evictAll()
        BakeImageLoader.svgXmlCache.evictAll()
        BakeImageLoader.naturalSizeCache.clear()
        ShadowSvgRasterizer.lastRequest = null
    }

    @Test
    fun sameEntryCountHasDifferentRetentionForIconsAndPhotoThumbnails() {
        for (side in listOf(8, 320)) {
            cache.evictAll()
            repeat(96) { cache.put("image-$it", bitmap(side)) }
            val retained = cache.snapshot().values
            val bytes = retained.sumOf { it.allocationByteCount }
            assertEquals(if (side == 8) 24_576 else 33_177_600, bytes)
            assertEquals(if (side == 8) 96 else 81, retained.size)
        }
    }

    @Test
    fun tinyImagesStillRespectTheEntryLimit() {
        repeat(96) { cache.put("icon-$it", bitmap(1)) }
        val hot = requireNotNull(cache.get("icon-0"))
        cache.put("icon-96", bitmap(1))
        assertNull(cache.get("icon-1"))
        assertSame(hot, cache.get("icon-0"))
        assertEquals(96, cache.snapshot().size)
    }

    @Test
    fun backgroundBitmapHitDoesNotKeepAnSvgWithoutItsSource() {
        repeat(96) {
            cache.put("svg-$it", bitmap(1))
            BakeImageLoader.svgXmlCache.put("svg-$it", "<svg/>")
        }
        // A background read touches only the bitmap, unlike the paired reads in BakeImageView.
        requireNotNull(cache.get("svg-0"))
        cache.put("svg-96", bitmap(1))
        BakeImageLoader.svgXmlCache.put("svg-96", "<svg/>")
        assertNull(BakeImageLoader.svgXmlCache.get("svg-0"))
        assertNull(cache.get("svg-0"))
    }

    @Test
    fun mixedSizesEvictTheLeastRecentlyUsedWithoutRecyclingIt() {
        val small = BakeBitmapCache(20)
        val icon = bitmap(1)
        val photo = bitmap(2)
        small.put("icon", icon)
        small.put("photo", photo)
        assertSame(icon, small.get("icon"))
        small.put("next", bitmap(1))
        assertNull(small.get("photo"))
        assertFalse(photo.isRecycled)
        assertSame(icon, small.get("icon"))
    }

    @Test
    fun replacementCreditsTheOldAllocationAndRejectsOversizeWithoutFlushingPeers() {
        val small = BakeBitmapCache(20)
        val old = bitmap(2)
        small.put("first", old)
        val replacement = bitmap(1)
        assertSame(old, small.put("first", replacement))
        val second = bitmap(2)
        small.put("second", second)
        val reused = bitmap(3)
        reused.reconfigure(1, 1, Bitmap.Config.ARGB_8888)
        assertEquals(4, reused.byteCount)
        assertEquals(36, reused.allocationByteCount)
        small.put("large", reused)
        assertNull(small.get("large"))
        assertSame(replacement, small.get("first"))
        assertSame(second, small.get("second"))
        assertFalse(old.isRecycled)
    }

    @Test
    fun svgLoadedAsABackgroundCanRasterizeForALargerImageView() {
        val context = RuntimeEnvironment.getApplication()
        val xml = "<svg width='12' height='12'></svg>"
        val src = "data:image/svg+xml,$xml"
        val host = View(context).apply { layout(0, 0, 24, 24) }
        BakeBackgroundImageDrawer().apply(
            host, src, 1, 0, true, true, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, null, null,
        ) {}
        assertEquals(Triple(xml, 24, 24), ShadowSvgRasterizer.lastRequest)

        val view = BakeImageView(context)
        view.applyFrame(0, 0, 48, 48)
        view.applySource(src, 0)
        val raster = (view.drawable as BitmapDrawable).bitmap
        assertEquals(48, raster.width)
        assertEquals(48, raster.height)
        assertEquals(Triple(xml, 48, 48), ShadowSvgRasterizer.lastRequest)
        assertEquals("{\"naturalWidth\":12.0,\"naturalHeight\":12.0}", view.naturalSizeJson())
    }

    @Test
    fun svgHitAfter97SourcesCanRasterizeAgainAtALargerSize() {
        fun xml(i: Int) = "<svg width='12' height='12'><title>$i</title></svg>"
        fun src(i: Int) = "data:image/svg+xml,${xml(i)}"
        fun key(i: Int) = BakeImageLayoutMath.imageCacheKey(null, null, src(i))
        val view = BakeImageView(RuntimeEnvironment.getApplication())
        view.applyFrame(0, 0, 24, 24)
        repeat(97) { view.applySource(src(it), 0) }
        assertNull(cache.get(key(0)))
        assertNull(BakeImageLoader.svgXmlCache.get(key(0)))
        val survivor = requireNotNull(cache.get(key(1)))
        ShadowSvgRasterizer.lastRequest = null
        view.applySource(src(1), 0)
        assertNull(ShadowSvgRasterizer.lastRequest)
        assertSame(survivor, (view.drawable as BitmapDrawable).bitmap)
        assertEquals(xml(1), BakeImageLoader.svgXmlCache.get(key(1)))
        assertEquals("{\"naturalWidth\":12.0,\"naturalHeight\":12.0}", view.naturalSizeJson())
        view.applyFrame(0, 0, 48, 48)
        assertEquals(Triple(xml(1), 48, 48), ShadowSvgRasterizer.lastRequest)
        assertEquals(48, (view.drawable as BitmapDrawable).bitmap.width)
    }
}
