package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A box without a height or a width shows none of its children when its `overflow` clips. Measured in Chromium
 * 159.0.8154.6 with a child of 40 x 20 px: 0 of 800 px with `hidden`, 800 with `visible`.
 *
 * The core sends one answer for both axes (`overflow_clip` in `bake-core/src/doc/paint.rs`), so there is no other case.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EmptyBoxClipTest {
    private val context = RuntimeEnvironment.getApplication()

    private fun boxOf(color: Int, clips: Boolean = false, border: Float = 0f, radius: Float = 0f) =
        BakeView(context).apply {
            applyVisual(
                bgArgb = color, rTL = radius, rTR = radius, rBR = radius, rBL = radius,
                borderWidthPx = border, borderArgb = Color.RED, opacity = 1f, overflowClip = clips, elevationPx = 0f,
            )
        }

    /** The green pixels of a child of 40 x 20 px at the start of [box], which is at (40, 24) in its page. */
    private fun shownOf(box: BakeView, width: Int, height: Int): Int {
        val page = boxOf(Color.WHITE).apply { applyFrame(0, 0, 160, 100) }
        box.applyFrame(40, 24, 40 + width, 24 + height)
        page.addView(box)
        box.addView(boxOf(Color.GREEN).apply { applyFrame(0, 0, 40, 20) })
        val picture = Bitmap.createBitmap(160, 100, Bitmap.Config.ARGB_8888)
        page.draw(Canvas(picture))
        return (0 until 100).sumOf { y -> (0 until 160).count { x -> picture.getPixel(x, y) == Color.GREEN } }
    }

    @Test
    fun aBoxWithoutAHeightShowsNoChild() = assertEquals(0, shownOf(boxOf(0, clips = true), width = 60, height = 0))

    @Test
    fun aBoxWithoutAWidthShowsNoChild() = assertEquals(0, shownOf(boxOf(0, clips = true), width = 0, height = 60))

    @Test
    fun aRoundBoxWithoutAHeightShowsNoChild() =
        assertEquals(0, shownOf(boxOf(0, clips = true, radius = 8f), width = 60, height = 0))

    @Test
    fun aScrollViewWithoutAHeightShowsNoChild() = assertEquals(0, shownOf(BakeScroll(context), width = 60, height = 0))

    @Test
    fun aBoxThatIsOnlyItsBorderShowsNoChild() =
        assertEquals(0, shownOf(boxOf(0, clips = true, border = 4f), width = 60, height = 8))

    @Test
    fun anEmptyBoxWithVisibleOverflowShowsItsChild() {
        assertEquals("no height", 800, shownOf(boxOf(0), width = 60, height = 0))
        assertEquals("no width", 800, shownOf(boxOf(0), width = 0, height = 60))
    }

    @Test
    fun aBoxWithASizeShowsThePartInIt() =
        assertEquals(300, shownOf(boxOf(0, clips = true), width = 30, height = 10))

    @Test
    fun aBoxThatOpensShowsItsChildAgain() {
        val box = boxOf(0, clips = true)
        shownOf(box, width = 60, height = 0)
        box.applyFrame(40, 24, 100, 84)
        val picture = Bitmap.createBitmap(160, 100, Bitmap.Config.ARGB_8888)
        (box.parent as BakeView).draw(Canvas(picture))
        assertEquals(Color.GREEN, picture.getPixel(50, 30))
    }
}
