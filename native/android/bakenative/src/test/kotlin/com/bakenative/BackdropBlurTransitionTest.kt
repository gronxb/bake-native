package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackdropBlurTransitionTest {
    private companion object {
        /** What the core adds to a tick that changed something a glass can show. */
        const val BEHIND_GLASS = 1 shl 30
    }

    private class CountingBakeView(context: Context) : BakeView(context) {
        var invalidateCount: Int = 0
            private set

        fun resetInvalidateCount() {
            invalidateCount = 0
        }

        override fun invalidate() {
            invalidateCount++
            super.invalidate()
        }
    }

    private fun newAttachedRoot(): Pair<Activity, BakeNativeRootView> {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.setBackgroundColor(Color.WHITE)
        root.devState.backdropBlurFn = { _, _, _, _ -> /* identity blur for deterministic pixel checks */ }
        activity.setContentView(root)
        root.layout(0, 0, 120, 120)
        root.pageScrollView.applyFrame(0, 0, 120, 120)
        return activity to root
    }

    private fun render(root: BakeNativeRootView): Bitmap {
        val out = Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        root.draw(Canvas(out))
        return out
    }

    @Test
    fun transitioningElementBehindBackdropBlurUpdatesDuringAndAfterMotionTicks() {
        val (activity, root) = newAttachedRoot()
        val behind = BakeView(activity)
        behind.applyVisual(
            bgArgb = Color.RED,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0f, overflowClip = false, elevationPx = 0f,
        )
        behind.applyFrame(10, 10, 110, 110)

        val glass = CountingBakeView(activity)
        glass.applyVisual(
            bgArgb = 0x1AFFFFFF,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        glass.applyFrame(10, 10, 110, 110)
        glass.setBackdropBlurRadius(4f)
        root.host.backdropBlurViews.add(glass)

        root.pageScrollView.addView(behind)
        root.pageScrollView.addView(glass)

        // Frame 0: behind is at opacity 0; initial backdrop capture sees white.
        root.onAfterNativeMutation()
        val frame0 = render(root)
        val px0 = frame0.getPixel(60, 60)
        assertTrue(
            "expected white backdrop on frame 0 while behind opacity=0, got #${Integer.toHexString(px0)}",
            Color.red(px0) > 230 && Color.green(px0) > 230 && Color.blue(px0) > 230,
        )

        // Mid-transition motion tick: behind rises to opacity 0.5 while motion is still active.
        glass.resetInvalidateCount()
        root.devState.tickMotionForTest = {
            behind.applyVisual(
                bgArgb = Color.RED,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 0.5f, overflowClip = false, elevationPx = 0f,
            )
            1 or BEHIND_GLASS
        }
        root.onMotionFrameTick(16_000_000L)
        assertTrue("motion tick must mark backdrop blur dirty while remaining > 0", root.backdropBlurDirty)
        val midFrame = render(root)
        val pxMid = midFrame.getPixel(60, 60)
        assertTrue(
            "expected reddish blended backdrop mid-transition, got #${Integer.toHexString(pxMid)}",
            Color.red(pxMid) > 200 && Color.green(pxMid) < 180 && Color.blue(pxMid) < 180,
        )
        assertTrue("refreshBackdropBlur must invalidate target view so HWUI updates its RenderNode", glass.invalidateCount > 0)

        // Final motion tick: behind reaches opacity 1.0 and motion finishes (remaining = 0).
        glass.resetInvalidateCount()
        root.devState.tickMotionForTest = {
            behind.applyVisual(
                bgArgb = Color.RED,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 1f, overflowClip = false, elevationPx = 0f,
            )
            0 or BEHIND_GLASS
        }
        root.onMotionFrameTick(250_000_000L)
        assertTrue("final motion tick must mark backdrop blur dirty when remaining == 0", root.backdropBlurDirty)
        val endFrame = render(root)
        val pxEnd = endFrame.getPixel(60, 60)
        assertTrue(
            "expected strong red behind translucent glass after transition completes, got #${Integer.toHexString(pxEnd)}",
            Color.red(pxEnd) > 210 && Color.green(pxEnd) < 60 && Color.blue(pxEnd) < 60,
        )
        assertTrue("refreshBackdropBlur must invalidate target view on final frame", glass.invalidateCount > 0)
    }

    @Test
    fun backdropBlurViewTransitioningOpacityFromZeroToOneRecapturesAndBecomesVisible() {
        val (activity, root) = newAttachedRoot()
        val behind = BakeView(activity)
        behind.applyVisual(
            bgArgb = Color.BLUE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        behind.applyFrame(10, 10, 110, 110)

        // Pure backdrop-filter view (transparent own background) fading in from opacity 0 -> 1.
        val glass = CountingBakeView(activity)
        glass.applyVisual(
            bgArgb = 0x00000000,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0f, overflowClip = false, elevationPx = 0f,
        )
        glass.applyFrame(10, 10, 110, 110)
        glass.setBackdropBlurRadius(6f)
        root.host.backdropBlurViews.add(glass)

        root.pageScrollView.addView(behind)
        root.pageScrollView.addView(glass)

        // Frame 0: glass alpha == 0 clears its blur bitmap.
        root.onAfterNativeMutation()
        render(root)
        assertFalse("blur bitmap should stay cleared while target alpha == 0", glass.backdropBlur?.hasBitmap == true)

        // Mid-transition: glass alpha rises to 0.5 -> must recapture blur bitmap and invalidate target.
        glass.resetInvalidateCount()
        root.devState.tickMotionForTest = {
            glass.applyVisual(
                bgArgb = 0x00000000,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 0.5f, overflowClip = false, elevationPx = 0f,
            )
            1 or BEHIND_GLASS
        }
        root.onMotionFrameTick(100_000_000L)
        render(root)
        assertTrue("backdrop blur bitmap must be recaptured once alpha rises > 0.01", glass.backdropBlur?.hasBitmap == true)
        assertTrue("target view must invalidate when blur bitmap is recaptured", glass.invalidateCount > 0)

        // Completion: glass reaches alpha 1.0 -> bitmap stays present and valid.
        root.devState.tickMotionForTest = {
            glass.applyVisual(
                bgArgb = 0x00000000,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 1f, overflowClip = false, elevationPx = 0f,
            )
            0 or BEHIND_GLASS
        }
        root.onMotionFrameTick(300_000_000L)
        val finalBmp = render(root)
        assertTrue("backdrop blur bitmap must remain present at opacity 1.0", glass.backdropBlur?.hasBitmap == true)
        val px = finalBmp.getPixel(60, 60)
        assertTrue("expected blue backdrop visible through glass, got #${Integer.toHexString(px)}", Color.blue(px) > 200)
    }

    @Test
    fun transitioningSiblingAppearsVisiblyOnScreenWithBackdropFilter() {
        val (activity, root) = newAttachedRoot()
        val glassHeader = BakeView(activity)
        glassHeader.applyVisual(
            bgArgb = 0x33000000,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
            zIndex = 10,
        )
        glassHeader.applyFrame(0, 0, 120, 40)
        glassHeader.setBackdropBlurRadius(8f)
        root.host.backdropBlurViews.add(glassHeader)

        val toast = BakeView(activity)
        toast.applyVisual(
            bgArgb = Color.GREEN,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0f, overflowClip = false, elevationPx = 0f,
            zIndex = 20,
        )
        toast.applyFrame(20, 10, 100, 90)

        root.pageScrollView.addView(glassHeader)
        root.pageScrollView.addView(toast)

        root.onAfterNativeMutation()
        val frame0 = render(root)
        assertTrue("toast starts invisible at opacity 0", Color.green(frame0.getPixel(60, 60)) > 230 && Color.red(frame0.getPixel(60, 60)) > 230)

        root.devState.tickMotionForTest = {
            toast.applyVisual(
                bgArgb = Color.GREEN,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 1f, overflowClip = false, elevationPx = 0f,
                zIndex = 20,
            )
            0 or BEHIND_GLASS
        }
        root.onMotionFrameTick(250_000_000L)
        val endFrame = render(root)
        // Both overlapping the backdrop-filter header (y=20) and below it (y=60), toast must be solid green.
        val overlapPx = endFrame.getPixel(60, 20)
        val lowerPx = endFrame.getPixel(60, 60)
        assertTrue(
            "expected green toast over backdrop-filter header at (60,20), got #${Integer.toHexString(overlapPx)}",
            Color.green(overlapPx) > 200 && Color.red(overlapPx) < 40 && Color.blue(overlapPx) < 40,
        )
        assertTrue(
            "expected green toast body at (60,60), got #${Integer.toHexString(lowerPx)}",
            Color.green(lowerPx) > 200 && Color.red(lowerPx) < 40 && Color.blue(lowerPx) < 40,
        )
    }

    /** Thirty frames of a movement that no glass can show, as a spinner inside the only glass. */
    @Test
    fun aTickDrawsTheGlassesAgainOnlyWhenTheCoreSaysSo() {
        val (activity, root) = newAttachedRoot()
        val glass = BakeView(activity)
        glass.applyFrame(10, 10, 110, 110)
        glass.setBackdropBlurRadius(4f)
        root.host.backdropBlurViews.add(glass)
        root.pageScrollView.addView(glass)
        var pictures = 0
        root.devState.backdropBlurFn = { _, _, _, _ -> pictures++ }
        root.onAfterNativeMutation()
        render(root)
        assertEquals("the commit", 1, pictures)
        for ((ticked, expected) in listOf(1 to 0, (1 or BEHIND_GLASS) to 30)) {
            pictures = 0
            root.devState.tickMotionForTest = { ticked }
            repeat(30) { frame ->
                root.onMotionFrameTick(16_000_000L * (frame + 1))
                render(root)
            }
            assertEquals("a tick that answers $ticked", expected, pictures)
        }
        pictures = 0
        root.devState.tickMotionForTest = { BEHIND_GLASS }
        root.onMotionFrameTick(900_000_000L)
        render(root)
        assertEquals("the last frame of a movement", 1, pictures)
    }
}
