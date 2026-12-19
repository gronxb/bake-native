package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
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
    private fun newAttachedRoot(): Pair<Activity, BakeNativeRootView> {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.setBackgroundColor(Color.WHITE)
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
    fun motionTicksCompositeTranslucentViewsWithoutSchedulingBlur() {
        val (activity, root) = newAttachedRoot()
        val behind = BakeView(activity)
        behind.applyVisual(
            bgArgb = Color.RED,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0f, overflowClip = false, elevationPx = 0f,
        )
        behind.applyFrame(10, 10, 110, 110)

        val glass = BakeView(activity)
        glass.applyVisual(
            bgArgb = 0x1AFFFFFF,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        glass.applyFrame(10, 10, 110, 110)

        root.pageScrollView.addView(behind)
        root.pageScrollView.addView(glass)

        root.onAfterNativeMutation()
        val frame0 = render(root)
        val px0 = frame0.getPixel(60, 60)
        assertTrue(
            "expected white backdrop on frame 0 while behind opacity=0, got #${Integer.toHexString(px0)}",
            Color.red(px0) > 230 && Color.green(px0) > 230 && Color.blue(px0) > 230,
        )

        // Mid-transition motion tick: behind rises to opacity 0.5 while motion is still active.
        root.devState.tickMotionForTest = {
            behind.applyVisual(
                bgArgb = Color.RED,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 0.5f, overflowClip = false, elevationPx = 0f,
            )
            1
        }
        root.onMotionFrameTick(16_000_000L)
        assertFalse(root.backdropBlurDirty)
        val midFrame = render(root)
        val pxMid = midFrame.getPixel(60, 60)
        assertTrue(
            "expected reddish blended backdrop mid-transition, got #${Integer.toHexString(pxMid)}",
            Color.red(pxMid) > 200 && Color.green(pxMid) < 180 && Color.blue(pxMid) < 180,
        )

        // Final motion tick: behind reaches opacity 1.0 and motion finishes (remaining = 0).
        root.devState.tickMotionForTest = {
            behind.applyVisual(
                bgArgb = Color.RED,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 1f, overflowClip = false, elevationPx = 0f,
            )
            0
        }
        root.onMotionFrameTick(250_000_000L)
        assertFalse(root.backdropBlurDirty)
        val endFrame = render(root)
        val pxEnd = endFrame.getPixel(60, 60)
        assertTrue(
            "expected strong red behind translucent glass after transition completes, got #${Integer.toHexString(pxEnd)}",
            Color.red(pxEnd) > 210 && Color.green(pxEnd) < 60 && Color.blue(pxEnd) < 60,
        )
    }

    @Test
    fun opacityTransitionNeverCapturesUnsupportedBackdrop() {
        val (activity, root) = newAttachedRoot()
        val behind = BakeView(activity)
        behind.applyVisual(
            bgArgb = Color.BLUE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        behind.applyFrame(10, 10, 110, 110)

        val glass = BakeView(activity)
        glass.applyVisual(
            bgArgb = 0x00000000,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 0f, overflowClip = false, elevationPx = 0f,
        )
        glass.applyFrame(10, 10, 110, 110)

        root.pageScrollView.addView(behind)
        root.pageScrollView.addView(glass)

        root.onAfterNativeMutation()
        assertTrue(root.host.backdropBlurViews.isEmpty())
        render(root)
        assertFalse("blur bitmap should stay cleared while target alpha == 0", glass.backdropBlur?.hasBitmap == true)

        root.devState.tickMotionForTest = {
            glass.applyVisual(
                bgArgb = 0x00000000,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 0.5f, overflowClip = false, elevationPx = 0f,
            )
            1
        }
        root.onMotionFrameTick(100_000_000L)
        render(root)
        assertFalse(glass.backdropBlur?.hasBitmap == true)

        root.devState.tickMotionForTest = {
            glass.applyVisual(
                bgArgb = 0x00000000,
                rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
                borderWidthPx = 0f, borderArgb = 0,
                opacity = 1f, overflowClip = false, elevationPx = 0f,
            )
            0
        }
        root.onMotionFrameTick(300_000_000L)
        val finalBmp = render(root)
        assertFalse(glass.backdropBlur?.hasBitmap == true)
        val px = finalBmp.getPixel(60, 60)
        assertTrue("expected blue backdrop visible through glass, got #${Integer.toHexString(px)}", Color.blue(px) > 200)
    }

    @Test
    fun transitioningSiblingRemainsVisibleAboveTranslucentHeader() {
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
            0
        }
        root.onMotionFrameTick(250_000_000L)
        val endFrame = render(root)
        // Both overlapping the translucent header (y=20) and below it (y=60), toast must be solid green.
        val overlapPx = endFrame.getPixel(60, 20)
        val lowerPx = endFrame.getPixel(60, 60)
        assertTrue(
            "expected green toast over translucent header at (60,20), got #${Integer.toHexString(overlapPx)}",
            Color.green(overlapPx) > 200 && Color.red(overlapPx) < 40 && Color.blue(overlapPx) < 40,
        )
        assertTrue(
            "expected green toast body at (60,60), got #${Integer.toHexString(lowerPx)}",
            Color.green(lowerPx) > 200 && Color.red(lowerPx) < 40 && Color.blue(lowerPx) < 40,
        )
    }
}
