package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.ui.platform.AbstractComposeView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** An app's own native view behind a `backdrop-filter: blur(...)`, drawn into the blur's bitmap. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BackdropBlurNativeViewTest {
    /**
     * Refuses a software canvas, as `Canvas.drawBitmap` does for a `Bitmap.Config.HARDWARE` bitmap.
     * Robolectric makes such a bitmap an `ARGB_8888` one. It fails with the canvas moved, saved and clipped.
     */
    private class HardwareImageView(context: Context) : View(context) {
        override fun onDraw(canvas: Canvas) {
            canvas.save()
            canvas.translate(37f, 41f)
            canvas.clipRect(0, 0, 1, 1)
            require(canvas.isHardwareAccelerated) { "Software rendering doesn't support hardware bitmaps" }
        }
    }

    /** Counts its draws: a Compose host must not start one, as an error in it leaves the host broken. */
    private class ComposeHost(context: Context) : AbstractComposeView(context) {
        var draws = 0
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit
        override fun dispatchDraw(canvas: Canvas) {
            draws++
            canvas.drawColor(Color.GREEN)
        }
    }

    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }.also {
        it.devState.backdropBlurFn = { _, _, _, _ -> }
        activity.setContentView(it)
        it.layout(0, 0, 120, 120)
        it.pageScrollView.applyFrame(0, 0, 120, 120)
    }

    private fun box(argb: Int, l: Int, t: Int, r: Int, b: Int) = BakeView(activity).apply {
        applyVisual(argb, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        applyFrame(l, t, r, b)
    }

    private fun glass() = box(0x1AFFFFFF, 0, 0, 120, 120).apply {
        setBackdropBlurRadius(4f)
        root.host.backdropBlurViews.add(this)
    }

    /** Red, with the image in its middle and a blue box after it, both 40 high. */
    private fun ViewGroup.addPage() {
        val page = box(Color.RED, 0, 0, 120, 120)
        page.addView(HardwareImageView(activity).apply { layout(0, 40, 120, 80) })
        page.addView(box(Color.BLUE, 0, 80, 120, 120))
        addView(page)
    }

    private fun assertBlurShowsAllButTheImage(glass: BakeView) {
        val blur = checkNotNull(glass.backdropBlur?.bitmap)
        assertEquals("above the image", Color.RED, blur.getPixel(60, 20))
        assertEquals("the image is left out", Color.RED, blur.getPixel(60, 60))
        assertEquals("drawn after the image, in its place", Color.BLUE, blur.getPixel(60, 100))
    }

    @Test
    fun aViewThatCannotDrawInSoftwareIsLeftOutOfTheBlur() {
        root.pageScrollView.addPage()
        val glass = glass().also(root.pageScrollView::addView)
        root.refreshActiveBackdropBlurs()
        assertBlurShowsAllButTheImage(glass)
    }

    @Test
    fun aViewThatCannotDrawInSoftwareIsLeftOutBesideAHiddenForeground() {
        // The page's own container also omits a child in front of the blur, which takes another path.
        root.pageScrollView.addView(box(Color.RED, 0, 0, 120, 120))
        root.pageScrollView.addView(HardwareImageView(activity).apply { layout(0, 40, 120, 80) })
        root.pageScrollView.addView(box(Color.BLUE, 0, 80, 120, 120))
        val glass = glass().also(root.pageScrollView::addView)
        root.pageScrollView.addView(box(Color.GREEN, 0, 0, 120, 120))
        root.refreshActiveBackdropBlurs()
        assertBlurShowsAllButTheImage(glass)
    }

    @Test
    fun aBlurOutsideThePageLeavesTheViewOutToo() {
        root.pageScrollView.addPage()
        val glass = glass().also { (activity.window.decorView as ViewGroup).addView(it) }
        val rootAt = IntArray(2).also(root::getLocationOnScreen)
        val glassAt = IntArray(2).also(glass::getLocationOnScreen)
        glass.applyFrame(0, 0, 120 + rootAt[0] - glassAt[0], 120 + rootAt[1] - glassAt[1])
        root.refreshActiveBackdropBlurs()
        assertBlurShowsAllButTheImage(glass)
    }

    @Test
    fun outsideACaptureTheErrorIsTheAppsToSee() {
        root.pageScrollView.addPage()
        val glass = glass().also(root.pageScrollView::addView)
        root.refreshActiveBackdropBlurs()
        checkNotNull(glass.backdropBlur?.bitmap)
        val shot = Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)
        assertThrows(IllegalArgumentException::class.java) { root.pageScrollView.draw(Canvas(shot)) }
    }

    @Test
    fun composeContentIsLeftOutBeforeItDraws() {
        val direct = ComposeHost(activity).apply { layout(0, 0, 120, 20) }
        val nested = ComposeHost(activity)
        val page = box(Color.RED, 0, 0, 120, 120)
        page.addView(direct)
        page.addView(FrameLayout(activity).apply { addView(nested); layout(0, 40, 120, 60) })
        nested.layout(0, 0, 120, 20)
        page.addView(box(Color.BLUE, 0, 80, 120, 120))
        root.pageScrollView.addView(page)
        val glass = glass().also(root.pageScrollView::addView)
        root.refreshActiveBackdropBlurs()
        val blur = checkNotNull(glass.backdropBlur?.bitmap)
        assertEquals("draws of the hosts", 0 to 0, direct.draws to nested.draws)
        assertEquals("behind the host", Color.RED, blur.getPixel(60, 10))
        assertEquals("behind the nested host", Color.RED, blur.getPixel(60, 50))
        assertEquals("after the hosts", Color.BLUE, blur.getPixel(60, 100))

        root.pageScrollView.draw(Canvas(Bitmap.createBitmap(120, 120, Bitmap.Config.ARGB_8888)))
        assertEquals("draws in a normal frame", 1 to 1, direct.draws to nested.draws)
    }

    @Test
    fun aNativeViewAroundBakeViewsKeepsThemInTheBlur() {
        // As in a List: only the Compose content inside a row's own view is left out.
        val row = box(Color.BLUE, 0, 0, 120, 120)
        row.addView(ComposeHost(activity).apply { layout(0, 0, 120, 40) })
        root.pageScrollView.addView(FrameLayout(activity).apply { addView(row); layout(0, 0, 120, 120) })
        row.applyFrame(0, 0, 120, 120)
        val glass = glass().also(root.pageScrollView::addView)
        root.refreshActiveBackdropBlurs()
        assertEquals(Color.BLUE, checkNotNull(glass.backdropBlur?.bitmap).getPixel(60, 20))
    }

    @Test
    fun whereOnlyComposeContentIsTheBlurShowsThePagesBackground() {
        root.lastSyncedPageBg = Color.CYAN
        root.pageScrollView.addView(ComposeHost(activity).apply { layout(0, 0, 120, 120) })
        val glass = glass().also(root.pageScrollView::addView)
        root.refreshActiveBackdropBlurs()
        assertEquals(Color.CYAN, checkNotNull(glass.backdropBlur?.bitmap).getPixel(60, 60))
    }
}
