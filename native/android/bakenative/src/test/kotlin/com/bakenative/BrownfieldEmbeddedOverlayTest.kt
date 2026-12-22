package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w400dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BrownfieldEmbeddedOverlayTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    private fun makeEmbeddedRoot(host: FrameLayout, l: Int, t: Int, r: Int, b: Int): BakeNativeRootView {
        val root = run {
            BakeNativeRootView.skipNativeInitForTest = true
            try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        }
        host.addView(root)
        root.layout(l, t, r, b)
        root.pageScrollView.layout(0, 0, r - l, b - t)
        return root
    }

    @Test
    fun overlayAboveModalStaysInModalWindowWithMatchingWindowCoordinates() {
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 390, 844)
        val host = FrameLayout(activity)
        activity.setContentView(host)
        host.layout(0, 0, 390, 844)
        val root = makeEmbeddedRoot(host, 40, 200, 340, 400)

        val modal = BakeModalView(activity)
        val overlayAbove = BakeModalView(activity)
        root.pageScrollView.addView(modal)
        root.pageScrollView.addView(overlayAbove)
        modal.applyFrame(0, 0, 390, 844)
        overlayAbove.applyFrame(0, 0, 390, 844)

        val entries = ArrayList<ResolvedOverlaySlot>(2).apply {
            add(ResolvedOverlaySlot().apply {
                set(modal, 0f, 0f, 390f, 844f, isModal = true, explicitLayer = true, trapFocus = true, inWindow = true)
            })
            add(ResolvedOverlaySlot().apply {
                set(overlayAbove, 0f, 0f, 390f, 844f, isModal = false, explicitLayer = true, trapFocus = false, inWindow = true)
            })
        }
        try {
            root.applyActiveOverlayStack(
                entries = entries,
                activeCount = 2,
                useModalDialog = true,
                backdropArgb = 0,
                openSheetView = null,
            )
            val dlg = checkNotNull(root.modalState.dialog)
            val container = checkNotNull(root.modalState.container)
            assertTrue("modal dialog must stay open when pass-through overlay sits above it", dlg.isShowing)
            assertSame(container, modal.parent)
            assertSame(container, overlayAbove.parent)
            assertTrue(container.indexOfChild(modal) < container.indexOfChild(overlayAbove))
            container.layout(0, 0, 390, 844)
            assertEquals(0, modal.left)
            assertEquals(0, modal.top)
            assertEquals(390, modal.width)
            assertEquals(844, modal.height)
            assertEquals(modal.left, overlayAbove.left)
            assertEquals(modal.top, overlayAbove.top)
            assertEquals(modal.width, overlayAbove.width)
            assertEquals(modal.height, overlayAbove.height)
        } finally {
            root.dismissModalDialog(clearNativeViewport = false)
        }
    }

    @Test
    fun nativeSheetFromSmallEmbeddedCardUsesWindowHeightForFloatingCheckAndWindowWidth() {
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 600, 1000)
        val host = FrameLayout(activity)
        activity.setContentView(host)
        host.layout(0, 0, 600, 1000)
        // Embedded card is only 300x200 inside a 600x1000 OS window.
        val root = makeEmbeddedRoot(host, 40, 200, 340, 400)

        // Sheet height is 260 (> 200 card height, but < 1000 OS window height!).
        val sheet = BakeModalView(activity)
        root.pageScrollView.addView(sheet)
        sheet.applyFrame(0, 0, 600, 260)

        root.presentOrUpdateSheetDialog(sheet)
        try {
            val dlg = checkNotNull(root.sheetState.dialog)
            val win = checkNotNull(dlg.window)
            assertTrue("260px sheet in 1000px OS window must stay a floating bottom sheet (not fillsPage vs 200px card)", win.isFloating)
            assertEquals(WindowManager.LayoutParams.MATCH_PARENT, win.attributes.width)
            assertEquals(WindowManager.LayoutParams.WRAP_CONTENT, win.attributes.height)
            val container = checkNotNull(root.sheetState.container)
            container.measure(
                View.MeasureSpec.makeMeasureSpec(600, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.AT_MOST),
            )
            container.layout(0, 0, 600, container.measuredHeight)
            assertEquals("native sheet must use OS window width (600), not card width (300)", 600, sheet.width)
            assertEquals(260, sheet.height)
        } finally {
            root.dismissSheetDialog(notifyJs = false)
        }
    }

    @Test
    fun backdropBlurInModalFromEmbeddedCardCapturesFullWindowAreaIncludingOuterNativeViews() {
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 400, 800)
        val host = android.widget.LinearLayout(activity).apply {
            orientation = android.widget.LinearLayout.VERTICAL
        }
        activity.setContentView(host)

        // Native view outside the embedded card (top of OS window, RED).
        val outerNativeBanner = View(activity).apply {
            setBackgroundColor(Color.RED)
        }
        host.addView(outerNativeBanner, android.widget.LinearLayout.LayoutParams(400, 120))

        // Embedded card below the native banner, narrower and offset (300x200, leftMargin=50, topMargin=80), GREEN.
        val root = run {
            BakeNativeRootView.skipNativeInitForTest = true
            try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        }
        host.addView(
            root,
            android.widget.LinearLayout.LayoutParams(300, 200).apply {
                leftMargin = 50
                topMargin = 80
            },
        )
        root.pageScrollView.setBackgroundColor(Color.GREEN)
        root.devState.backdropBlurFn = { _, _, _, _ -> /* identity blur for deterministic pixel assertions */ }

        val modal = BakeModalView(activity)
        val blurScrim = BakeView(activity)
        blurScrim.backdropBlur = BakeBackdropBlurState(12f)
        modal.addView(blurScrim)
        root.host.backdropBlurViews.add(blurScrim)

        root.presentOrUpdateModalDialog(modal, Color.TRANSPARENT)
        try {
            shadowOf(Looper.getMainLooper()).idle()
            decor.measure(
                View.MeasureSpec.makeMeasureSpec(400, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
            )
            decor.layout(0, 0, 400, 800)
            val container = checkNotNull(root.modalState.container)
            container.layout(0, 0, 400, 800)
            modal.applyFrame(0, 0, 400, 800)
            blurScrim.applyFrame(0, 0, 400, 800)

            root.refreshActiveBackdropBlurs()
            val bmp = blurScrim.backdropBlur?.bitmap
            assertNotNull("modal backdrop-blur must produce a bitmap", bmp)
            assertEquals("modal backdrop-blur must cover full OS window width (400), not card width (300)", 400, bmp!!.width)
            assertEquals("modal backdrop-blur must cover full OS window height (800), not card height (200)", 800, bmp.height)
            val decorLoc = IntArray(2).also { decor.getLocationInWindow(it) }
            val bannerLoc = IntArray(2).also { outerNativeBanner.getLocationInWindow(it) }
            val cardLoc = IntArray(2).also { root.getLocationInWindow(it) }
            val bx = bannerLoc[0] - decorLoc[0] + 20
            val by = bannerLoc[1] - decorLoc[1] + 20
            val cx = cardLoc[0] - decorLoc[0] + 20
            val cy = cardLoc[1] - decorLoc[1] + 20
            // Pixel over outerNativeBanner (OUTSIDE the embedded card) -> must capture RED!
            assertEquals(Color.RED, bmp.getPixel(bx, by))
            // Pixel over the embedded card -> must capture GREEN!
            assertEquals(Color.GREEN, bmp.getPixel(cx, cy))
        } finally {
            root.dismissModalDialog(clearNativeViewport = false)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }
}
