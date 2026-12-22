package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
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

    /** A window with an image outside a 300x200 card, and a blurred full-window Modal the card opened. */
    private class BlurredModal(
        val root: BakeNativeRootView,
        val decor: ViewGroup,
        val image: ImageView,
        val scrim: BakeView,
    ) {
        /** What the window shows where the image and the card are, as `PixelCopy` would read it. */
        val requests = ArrayList<Pair<Rect, (Int) -> Unit>>()

        fun originInDecor(view: View): Pair<Int, Int> {
            val v = IntArray(2).also { view.getLocationInWindow(it) }
            val d = IntArray(2).also { decor.getLocationInWindow(it) }
            return v[0] - d[0] to v[1] - d[1]
        }

        /** Copies waiting for the window's next frame; `null` when each frame is shown at once. */
        var frames: ArrayList<() -> Unit>? = null

        fun installPixelCopy() {
            root.devState.afterWindowFrameFn = { _, action -> frames?.add(action) ?: action() }
            root.devState.windowPixelCopyFn = { _, src, dest, done ->
                val canvas = Canvas(dest)
                canvas.drawColor(Color.WHITE)
                for ((view, color) in listOf(image to Color.RED, root to Color.GREEN)) {
                    val (x, y) = originInDecor(view)
                    val paint = Paint().apply { this.color = color }
                    val left = (x - src.left).toFloat()
                    val top = (y - src.top).toFloat()
                    canvas.drawRect(left, top, left + view.width, top + view.height, paint)
                }
                requests.add(Rect(src) to done)
            }
        }
    }

    private fun withBlurredModal(block: BlurredModal.() -> Unit) {
        val decor = activity.window.decorView as ViewGroup
        decor.layout(0, 0, 400, 800)
        val host = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        activity.setContentView(host)
        val image = ImageView(activity).apply { setBackgroundColor(Color.RED) }
        host.addView(image, LinearLayout.LayoutParams(400, 120))
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
        host.addView(root, LinearLayout.LayoutParams(300, 200).apply { leftMargin = 50; topMargin = 80 })
        root.pageScrollView.setBackgroundColor(Color.GREEN)
        root.devState.backdropBlurFn = { _, _, _, _ -> }

        val modal = BakeModalView(activity)
        val scrim = BakeView(activity)
        scrim.backdropBlur = BakeBackdropBlurState(12f)
        modal.addView(scrim)
        root.host.backdropBlurViews.add(scrim)
        root.pageScrollView.addView(modal)
        shadowOf(Looper.getMainLooper()).idle()
        modal.applyFrame(0, 0, 400, 800)
        scrim.applyFrame(0, 0, 400, 800)
        val fixture = BlurredModal(root, decor, image, scrim).apply { installPixelCopy() }
        root.presentOrUpdateModalDialog(modal, Color.TRANSPARENT)
        try {
            shadowOf(Looper.getMainLooper()).idle()
            checkNotNull(root.modalState.container).layout(0, 0, 400, 800)
            modal.applyFrame(0, 0, 400, 800)
            scrim.applyFrame(0, 0, 400, 800)
            fixture.requests.clear()
            scrim.backdropBlur = BakeBackdropBlurState(12f)
            fixture.block()
        } finally {
            root.dismissModalDialog(clearNativeViewport = false)
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    @Test
    fun backdropBlurInModalFromEmbeddedCardCapturesFullWindowAreaIncludingOuterNativeViews() = withBlurredModal {
        root.refreshActiveBackdropBlurs()
        assertEquals(Rect(0, 0, 400, 800), requests.single().first)
        requests[0].second(PixelCopy.SUCCESS)
        val blur = checkNotNull(scrim.backdropBlur?.bitmap)
        assertEquals("the blur covers the window, not the 300x200 card", 400 to 800, blur.width to blur.height)
        for ((view, color) in listOf(image to Color.RED, root to Color.GREEN)) {
            val (x, y) = originInDecor(view)
            assertEquals(color, blur.getPixel(x + 20, y + 20))
        }
    }

    @Test
    fun backdropBlurNeverDrawsTheHostWindowInSoftware() = withBlurredModal {
        // Robolectric cannot create a HARDWARE bitmap (it returns ARGB_8888), so this stands in for one:
        // it refuses a software canvas as the platform does. The Brownfield app's offset overlay
        // screen shows a real one on a device.
        val hardware = object : ColorDrawable(Color.RED) {
            override fun draw(canvas: Canvas) {
                require(canvas.isHardwareAccelerated) { "Software rendering doesn't support hardware bitmaps" }
                super.draw(canvas)
            }
        }
        image.setImageDrawable(hardware)
        val shot = Bitmap.createBitmap(400, 800, Bitmap.Config.ARGB_8888)
        assertThrows(IllegalArgumentException::class.java) { decor.draw(Canvas(shot)) }

        root.refreshActiveBackdropBlurs()
        requests.single().second(PixelCopy.SUCCESS)
        assertNotNull(scrim.backdropBlur?.bitmap)
    }

    @Test
    fun openBlurredModalOverStillPageNeverCapturesAgain() = withBlurredModal {
        root.refreshActiveBackdropBlurs()
        root.refreshActiveBackdropBlurs()
        assertEquals("one copy at a time", 1, requests.size)
        requests[0].second(PixelCopy.SUCCESS)
        val first = checkNotNull(scrim.backdropBlur?.bitmap)

        repeat(5) {
            checkNotNull(root.modalState.container).layout(0, 0, 400, 800)
            root.refreshActiveBackdropBlurs()
            decor.viewTreeObserver.dispatchOnPreDraw()
            shadowOf(Looper.getMainLooper()).idle()
        }
        assertEquals("a still page is captured once", 1, requests.size)

        root.invalidateBackdropBlurs()
        root.refreshActiveBackdropBlurs()
        assertEquals(2, requests.size)
        assertSame("the previous blur stays until the copy arrives", first, scrim.backdropBlur?.bitmap)
        requests[1].second(PixelCopy.ERROR_UNKNOWN)
        assertSame("a failed copy keeps the previous blur", first, scrim.backdropBlur?.bitmap)
    }

    @Test
    fun aPageChangeIsCopiedOnlyOnceTheWindowShowsIt() = withBlurredModal {
        val pending = ArrayList<() -> Unit>().also { frames = it }
        root.invalidateBackdropBlurs()
        root.refreshActiveBackdropBlurs()
        assertEquals("the window still shows the page before the change", 0, requests.size)
        root.refreshActiveBackdropBlurs()
        assertEquals("one wait at a time", 1, pending.size)
        pending.single()()
        requests.single().second(PixelCopy.SUCCESS)
        root.refreshActiveBackdropBlurs()
        assertEquals("a still page waits for no more frames", 1, pending.size)
        assertNotNull(scrim.backdropBlur?.bitmap)
    }

    @Test
    fun pageChangeDuringACopyIsCapturedAfterIt() = withBlurredModal {
        root.refreshActiveBackdropBlurs()
        root.invalidateBackdropBlurs()
        root.refreshActiveBackdropBlurs()
        assertEquals("one copy at a time", 1, requests.size)
        requests[0].second(PixelCopy.SUCCESS)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals("the page changed while the first copy ran", 2, requests.size)
        requests[1].second(PixelCopy.SUCCESS)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(2, requests.size)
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

    @Test
    fun sheetDoesNotTakeTheActivitysStatusBarInsetBeforeItHasAWindow() {
        val host = FrameLayout(activity)
        activity.setContentView(host)
        val root = makeEmbeddedRoot(host, 40, 120, 360, 320)
        val insets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 59, 0, 34))
            .build()
        root.updateSheetViewport(400, 800, insets)
        assertEquals(0f, root.sheetState.lastInsetTop, 0f)
        assertEquals(34f, root.sheetState.lastInsetBottom, 0f)
    }
}
