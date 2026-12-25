package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A flat group draws into the recording of its owner, the nearest ancestor that is not flat. Android keeps
 * recordings between frames, so every change in the group has to make the owner record again. Android's own
 * calls (`addView`, `removeView`, `layout`, `setVisibility`) do not go through `View.invalidate()`.
 *
 * The pictures come from the kept recordings of a window with hardware acceleration. In a software window
 * Android draws everything in the changed area again, and none of this can go wrong.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w400dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FlatPaintRedrawTest {
    /** Counts how often a child asks for a new recording of itself. */
    private class Page(context: Context) : BakeView(context) {
        var signals = 0

        override fun onDescendantInvalidated(child: View, target: View) {
            if (child === target) signals++
            super.onDescendantInvalidated(child, target)
        }
    }

    private class Swatch(context: Context) : View(context) {
        var color = Color.RED

        override fun onDraw(canvas: Canvas) = canvas.drawColor(color)
    }

    private lateinit var activity: Activity
    private lateinit var page: Page
    private lateinit var owner: BakePaintGroup

    @Before fun open() {
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        page = Page(activity).apply { applyFrame(0, 0, 200, 200) }
        activity.setContentView(page)
        owner = group(page, 0, 0, 200, 200, Color.WHITE, flat = false)
        picture()
        assertTrue("SETUP: the window keeps recordings", page.isHardwareAccelerated)
    }

    private fun group(l: Int, t: Int, r: Int, b: Int, color: Int = 0, flat: Boolean = true) = BakePaintGroup(activity).apply {
        applyFrame(l, t, r, b)
        applyVisual(color, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f, 0, 0)
        flatPaint = flat
    }

    private fun group(parent: ViewGroup, l: Int, t: Int, r: Int, b: Int, color: Int = 0, flat: Boolean = true) =
        group(l, t, r, b, color, flat).also(parent::addView)

    private fun picture(): Bitmap {
        val main = shadowOf(Looper.getMainLooper())
        main.idle()
        val decor = activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        var result = -1
        PixelCopy.request(activity.window, bitmap, { result = it }, Handler(Looper.getMainLooper()))
        main.idle()
        assertEquals("SETUP: a picture of the window", PixelCopy.SUCCESS, result)
        return bitmap
    }

    private fun redrawAll(view: View) {
        view.invalidate()
        if (view is ViewGroup) for (i in 0 until view.childCount) redrawAll(view.getChildAt(i))
    }

    /** After [change] the kept recordings show what a page shows that draws everything again. */
    private fun assertShown(change: () -> Unit) {
        val before = picture()
        change()
        val kept = picture()
        redrawAll(page)
        val fresh = picture()
        assertFalse("SETUP: the change can be seen", fresh.sameAs(before))
        assertFalse("the page still shows the picture from before the change", kept.sameAs(before))
        assertTrue("the page shows the change", kept.sameAs(fresh))
    }

    @Test fun aViewThatOrdersNoRedrawKeepsItsOldPicture() {
        val swatch = Swatch(activity).also(owner::addView)
        swatch.layout(10, 10, 60, 60)
        val before = picture()
        swatch.color = Color.BLUE
        assertTrue("SETUP: the recordings are kept between two pictures", picture().sameAs(before))
        swatch.invalidate()
        assertFalse(picture().sameAs(before))
    }

    @Test fun anInsertedFlatViewIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        assertShown { group(row, 0, 0, 40, 40, Color.RED) }
    }

    @Test fun anInsertedViewWithItsOwnRecordingIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        assertShown { group(row, 0, 0, 40, 40, Color.RED, flat = false) }
    }

    @Test fun aViewInsertedTwoFlatLevelsDeepIsPainted() {
        val row = group(group(owner, 10, 10, 110, 60), 5, 5, 95, 45)
        assertShown { group(row, 0, 0, 30, 30, Color.RED) }
    }

    /** As a composer that shows Stop, and Send after the first letter. */
    @Test fun aButtonThatReplacesAnotherOneIsPainted() {
        fun button(color: Int) = group(0, 0, 50, 50, flat = false).also { group(group(it, 5, 5, 45, 45, color), 10, 10, 30, 30, Color.BLACK) }
        val row = group(owner, 10, 10, 160, 60)
        val stop = button(Color.RED).also(row::addView)
        assertShown {
            row.removeView(stop)
            row.addView(button(Color.BLUE))
        }
    }

    @Test fun aRemovedViewIsGone() {
        val row = group(owner, 10, 10, 110, 60)
        val views = listOf(group(row, 0, 0, 40, 40, Color.RED), group(row, 50, 0, 90, 40, Color.BLUE, flat = false))
        for (view in views) assertShown { row.removeView(view) }
    }

    @Test fun aNewFrameIsPainted() {
        val row = group(owner, 10, 10, 160, 110)
        for (flat in listOf(true, false)) {
            val view = group(row, 0, 0, 40, 40, Color.RED, flat)
            assertShown { view.applyFrame(0, 0, 80, 30) }
            assertShown { view.applyFrame(30, 20, 110, 50) }
            assertShown { row.removeView(view) }
        }
        val view = group(row, 0, 0, 40, 40, Color.RED)
        assertShown { row.applyFrame(20, 40, 170, 140) }
        assertShown { view.applyFrame(0, 0, 60, 60) }
    }

    @Test fun visibilityIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(true, false)) {
            val view = group(row, 0, 0, 40, 40, Color.RED, flat)
            for (hidden in listOf(View.INVISIBLE, View.GONE)) {
                assertShown { view.visibility = hidden }
                assertShown { view.visibility = View.VISIBLE }
            }
            assertShown { row.removeView(view) }
        }
    }

    @Test fun aViewThatGoesToAnotherParentIsPaintedThereOnly() {
        val flat = group(owner, 10, 10, 90, 60)
        val own = group(owner, 100, 10, 180, 60, flat = false)
        val view = group(flat, 0, 0, 40, 40, Color.RED)
        assertShown { own.adopt(view, flat, 0) }
        assertShown { flat.adopt(view, own, 0) }
        assertShown {
            flat.removeView(view)
            own.addView(view)
        }
        assertShown {
            own.removeView(view)
            flat.addView(view)
        }
    }

    @Test fun aFlatGroupThatGetsAndLosesItsOwnRecordingIsPainted() {
        val row = group(owner, 10, 10, 110, 60)
        for (flat in listOf(false, true)) {
            row.flatPaint = flat
            lateinit var view: View
            assertShown { view = group(row, 0, 0, 40, 40, Color.RED) }
            assertShown { row.removeView(view) }
        }
    }

    /** Android passes nothing on from a view without a size. Its children can still be seen. */
    private fun assertAnEmptyGroupShowsItsChildren(empty: BakePaintGroup) {
        for (flat in listOf(true, false)) {
            lateinit var view: View
            assertShown { view = group(empty, 0, 0, 40, 40, Color.RED, flat) }
            assertShown { empty.removeView(view) }
        }
    }

    @Test fun aChangeInAFlatGroupWithoutASizeIsPainted() = assertAnEmptyGroupShowsItsChildren(group(owner, 10, 10, 10, 10))

    @Test fun aChangeInAnyGroupWithoutASizeIsPainted() =
        assertAnEmptyGroupShowsItsChildren(group(owner, 10, 10, 10, 10, flat = false))

    @Test fun manyInsertsAskTheOwnerOnce() {
        val row = group(owner, 0, 0, 200, 200)
        picture()
        page.signals = 0
        repeat(60) { group(row, 0, it * 3, 100, it * 3 + 2, Color.RED) }
        assertEquals("new recordings the owner asked for", 1, page.signals)
    }

    @Test fun aChangeBelowAnotherRecordingLeavesTheOwnerAlone() {
        val row = group(owner, 0, 0, 200, 200)
        for (between in listOf(group(row, 0, 0, 90, 90, flat = false), BakeView(activity).apply { applyFrame(100, 0, 190, 90) }.also(row::addView))) {
            val leaf = group(between, 0, 0, 40, 40, Color.RED)
            picture()
            page.signals = 0
            leaf.applyFrame(0, 0, 50, 40)
            leaf.invalidate()
            assertEquals("new recordings the owner asked for", 0, page.signals)
        }
    }
}
