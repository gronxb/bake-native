package com.bakenative

import android.graphics.Bitmap
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeBitmapCacheTest {
    private val cache = BakeImageLoader.bitmapCache
    private val originalLimit = cache.maxSize()

    @After
    fun resetCache() {
        cache.evictAll()
        cache.resize(originalLimit)
    }

    private fun bitmap(side: Int) = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)

    @Test
    fun theSameBudgetHoldsAll96IconsButOnlyTwoLargerImages() {
        // Scale the budget to 128 KiB so the 96 larger images allocate only 6 MiB in total.
        cache.resize(128 * 1024)
        fun retainedBytes(side: Int): Int {
            cache.evictAll()
            repeat(96) { cache.put("image-$it", bitmap(side)) }
            return cache.snapshot().values.sumOf { it.allocationByteCount }
        }
        assertEquals(96 * 1024, retainedBytes(16))
        assertEquals(128 * 1024, retainedBytes(128))
        assertEquals(setOf("image-94", "image-95"), cache.snapshot().keys)
        assertEquals(32 * 1024 * 1024, originalLimit)
    }

    @Test
    fun aHitKeepsTheSameBitmapAndEvictsTheLeastRecentlyUsedWithoutRecyclingIt() {
        cache.resize(8)
        val hot = bitmap(1)
        val heldByView = bitmap(1)
        cache.put("hot", hot)
        cache.put("cold", heldByView)
        assertSame(hot, cache.get("hot"))
        cache.put("new", bitmap(1))
        assertNull(cache.get("cold"))
        assertFalse(heldByView.isRecycled)
        assertSame(hot, cache.get("hot"))
        assertEquals(8, cache.size())
    }

    @Test
    fun replacingAnImageChargesTheNewAllocationEvenWhenItsPixelsWereReconfigured() {
        val large = bitmap(16)
        large.reconfigure(1, 1, Bitmap.Config.ARGB_8888)
        assertEquals(4, large.byteCount)
        assertEquals(1024, large.allocationByteCount)
        cache.put("image", large)
        assertEquals(1024, cache.size())
        assertSame(large, cache.put("image", bitmap(1)))
        assertEquals(4, cache.size())
        assertFalse(large.isRecycled)
    }

    @Test
    fun aSingleOversizedImageIsNotRetainedOrRecycled() {
        cache.resize(8)
        val image = bitmap(2)
        cache.put("oversized", image)
        assertNull(cache.get("oversized"))
        assertEquals(0, cache.size())
        assertFalse(image.isRecycled)
    }
}
