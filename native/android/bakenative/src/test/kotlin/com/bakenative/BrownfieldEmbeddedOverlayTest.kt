package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.hardware.HardwareBuffer
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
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
    fun backdropBlurInModalHandlesHardwareBitmapHostViewViaPixelCopyWithZeroStillPageRecaptures() {
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 400, 800)
        val host = android.widget.LinearLayout(activity).apply {
            orientation = android.widget.LinearLayout.VERTICAL
        }
        activity.setContentView(host)

        // Host ImageView displaying a HARDWARE bitmap outside the embedded card (Coil/Glide default).
        // Drawing this view into a software Canvas throws "Software rendering doesn't support hardware bitmaps".
        val hwBuffer = HardwareBuffer.create(
            64,
            64,
            HardwareBuffer.RGBA_8888,
            1,
            HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE,
        )
        val hwBitmap = try {
            Bitmap.wrapHardwareBuffer(hwBuffer, null)
        } finally {
            hwBuffer.close()
        }
        val outerHardwareImage = object : ImageView(activity) {
            override fun onDraw(canvas: Canvas) {
                if (!canvas.isHardwareAccelerated) {
                    throw IllegalStateException("Software rendering doesn't support hardware bitmaps")
                }
                super.onDraw(canvas)
            }
        }.apply {
            if (hwBitmap != null) {
                assertEquals(Bitmap.Config.HARDWARE, hwBitmap.config)
                setImageBitmap(hwBitmap)
            }
            setBackgroundColor(Color.RED)
        }
        host.addView(outerHardwareImage, android.widget.LinearLayout.LayoutParams(400, 120))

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

        val copyRequests = ArrayList<Pair<Rect, (Int) -> Unit>>()
        var copyCount = 0
        root.devState.windowPixelCopyFn = { win, srcRect, dest, onFinished ->
            copyCount++
            // Simulate GPU PixelCopy reading the Activity window: top banner RED, embedded card GREEN.
            val decorLoc = IntArray(2).also { win.decorView.getLocationInWindow(it) }
            val bannerLoc = IntArray(2).also { outerHardwareImage.getLocationInWindow(it) }
            val cardLoc = IntArray(2).also { root.getLocationInWindow(it) }
            val c = Canvas(dest)
            c.drawColor(Color.WHITE)
            val paint = android.graphics.Paint()
            paint.color = Color.RED
            c.drawRect(
                (bannerLoc[0] - decorLoc[0] - srcRect.left).toFloat(),
                (bannerLoc[1] - decorLoc[1] - srcRect.top).toFloat(),
                (bannerLoc[0] - decorLoc[0] + outerHardwareImage.width - srcRect.left).toFloat(),
                (bannerLoc[1] - decorLoc[1] + outerHardwareImage.height - srcRect.top).toFloat(),
                paint,
            )
            paint.color = Color.GREEN
            c.drawRect(
                (cardLoc[0] - decorLoc[0] - srcRect.left).toFloat(),
                (cardLoc[1] - decorLoc[1] - srcRect.top).toFloat(),
                (cardLoc[0] - decorLoc[0] + root.width - srcRect.left).toFloat(),
                (cardLoc[1] - decorLoc[1] + root.height - srcRect.top).toFloat(),
                paint,
            )
            copyRequests.add(Rect(srcRect) to onFinished)
        }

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

            // Confirm a software draw of decorView would indeed crash on the hardware-bitmap host view.
            assertThrows(IllegalStateException::class.java) {
                val sw = Bitmap.createBitmap(400, 800, Bitmap.Config.ARGB_8888)
                decor.draw(Canvas(sw))
            }

            // 1. Trigger capture: MUST use PixelCopy (never software decorView.draw() which would throw on HARDWARE bitmap).
            root.refreshActiveBackdropBlurs()
            assertEquals("first refresh must start exactly one PixelCopy request", 1, copyCount)
            assertEquals(Rect(0, 0, 400, 800), copyRequests[0].first)

            // While copy is still in flight, a second refresh must NOT start a duplicate copy.
            root.refreshActiveBackdropBlurs()
            assertEquals("in-flight PixelCopy must suppress duplicate requests", 1, copyCount)

            // Complete the async PixelCopy.
            copyRequests[0].second(PixelCopy.SUCCESS)
            val firstBmp = blurScrim.backdropBlur?.bitmap
            assertNotNull("completed PixelCopy must install blurred bitmap", firstBmp)
            assertEquals(400, firstBmp!!.width)
            assertEquals(800, firstBmp.height)

            val decorLoc = IntArray(2).also { decor.getLocationInWindow(it) }
            val bannerLoc = IntArray(2).also { outerHardwareImage.getLocationInWindow(it) }
            val cardLoc = IntArray(2).also { root.getLocationInWindow(it) }
            assertEquals(Color.RED, firstBmp.getPixel(bannerLoc[0] - decorLoc[0] + 20, bannerLoc[1] - decorLoc[1] + 20))
            assertEquals(Color.GREEN, firstBmp.getPixel(cardLoc[0] - decorLoc[0] + 20, cardLoc[1] - decorLoc[1] + 20))

            // 2. Still page: repeated refreshes and unchanged container layout must perform ZERO recaptures!
            container.layout(0, 0, 400, 800)
            root.refreshActiveBackdropBlurs()
            root.refreshActiveBackdropBlurs()
            root.refreshActiveBackdropBlurs()
            assertEquals("still page must perform zero repeated captures", 1, copyCount)

            // 3. When scene actually changes, a new copy runs while keeping the previous bitmap intact until completion.
            root.invalidateBackdropBlurs()
            root.refreshActiveBackdropBlurs()
            assertEquals("scene mutation triggers exactly one fresh PixelCopy", 2, copyCount)
            assertSame("previous blurred bitmap must stay visible until next PixelCopy arrives", firstBmp, blurScrim.backdropBlur?.bitmap)
            // Even if a copy fails, the previous bitmap remains intact (never crashes or blanks).
            copyRequests[1].second(PixelCopy.ERROR_UNKNOWN)
            assertSame("failed PixelCopy must retain previous blurred bitmap", firstBmp, blurScrim.backdropBlur?.bitmap)
        } finally {
            root.dismissModalDialog(clearNativeViewport = false)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    @Test
    fun tabletSheetUnchangedUpdatesTriggerZeroExtraCommitsAndSurviveModalOpenClose() {
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 1200, 800)
        val host = FrameLayout(activity)
        activity.setContentView(host)
        host.layout(0, 0, 1200, 800)
        // Narrow embedded card (320x200) inside a 1200x800 tablet window.
        val root = makeEmbeddedRoot(host, 40, 120, 360, 320)

        var sheetCommits = 0
        val recordedWidths = ArrayList<Float>()
        root.devState.onSheetViewportCommitForTest = { wDp, _ ->
            sheetCommits++
            recordedWidths.add(wDp)
        }

        val sheet = BakeModalView(activity)
        root.pageScrollView.addView(sheet)
        sheet.applyFrame(0, 0, 720, 300)

        root.presentOrUpdateSheetDialog(sheet)
        try {
            val container = checkNotNull(root.sheetState.container)
            // Tablet Dialog sizes container to 720px (narrower than 1200px decorView).
            container.layout(0, 0, 720, 300)
            val commitsAfterInitialLayout = sheetCommits
            assertEquals(720f, root.sheetState.lastVpW, 0.5f)

            // Unchanged sheet updates must use container's measured width (720), causing ZERO extra commits!
            repeat(5) {
                root.presentOrUpdateSheetDialog(sheet)
            }
            assertEquals(
                "unchanged tablet sheet updates must trigger 0 extra commits (no 1200<->720 oscillation)",
                commitsAfterInitialLayout,
                sheetCommits,
            )

            // Opening and closing a <Modal> on top of the sheet must NOT clear or overwrite sheet_viewport!
            val modal = BakeModalView(activity)
            root.pageScrollView.addView(modal)
            root.presentOrUpdateModalDialog(modal, Color.TRANSPARENT)
            assertEquals("sheet viewport width stays 720 while Modal is open", 720f, root.sheetState.lastVpW, 0.5f)
            root.dismissModalDialog(clearNativeViewport = false)
            assertEquals("sheet viewport width stays 720 after Modal closes", 720f, root.sheetState.lastVpW, 0.5f)
        } finally {
            root.dismissSheetDialog(notifyJs = false)
        }
    }
}
