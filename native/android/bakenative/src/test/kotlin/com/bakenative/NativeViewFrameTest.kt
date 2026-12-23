package com.bakenative

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import java.time.Duration
import org.junit.After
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

/** Takes a child in without asking for a layout, as a list does while it scrolls. */
private class QuietPage(context: Context) : FrameLayout(context) {
    fun addQuietly(child: View) {
        addViewInLayout(child, 0, LayoutParams(420, 260), true)
    }
}

/** A Compose view gets its layout after each kind of attach, also when no layout pass follows. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "xhdpi")
class NativeViewFrameTest {
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    private val activity = controller.get()
    private lateinit var widget: ComposeWidget
    private lateinit var page: QuietPage
    private lateinit var holder: FrameLayout
    private lateinit var box: View

    /** [holder] is the parent of the native view [box], and is not in the window yet. */
    @Before
    fun setUp() {
        BakeNativeCustomViewRegistry.register(object : NativeView<ComposeWidget> {
            override fun definition() = ViewDefinition<ComposeWidget> {
                Name(NAME)
                View { context -> ComposeWidget(context).also { widget = it } }
            }
        })
        box = BakeNativeCustomViewRegistry.create(BakeNativeCustomViewRegistry.typeIdFor(NAME), activity)!!
        holder = FrameLayout(activity).apply { addView(box, FrameLayout.LayoutParams(400, 200)) }
        page = QuietPage(activity)
        activity.setContentView(page)
        rest()
    }

    @After
    fun tearDown() {
        BakeNativeCustomViewRegistry.unregister(NAME)
        controller.pause().stop().destroy()
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))

    private fun giveSize() {
        holder.measure(
            View.MeasureSpec.makeMeasureSpec(420, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(260, View.MeasureSpec.EXACTLY),
        )
        holder.layout(0, 0, 420, 260)
        assertEquals("the native view has its size before the attach", 400, box.width)
    }

    private fun assertDrawn() {
        rest()
        widget.draw(Canvas(Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888)))
        assertEquals("every drawn frame", listOf("400 x 200, content 40"), widget.drawn.distinct())
    }

    @Test
    fun aViewOnTheScreenIsLaidOutWithoutALayoutPassWhenItsParentIsAttached() {
        giveSize()
        page.addQuietly(holder)
        assertTrue("the view is attached and shown", box.isAttachedToWindow && box.isShown)
        assertFalse("a layout of the window is asked for", page.rootView.isLayoutRequested)
        assertDrawn()
    }

    @Test
    fun aHiddenViewWithASizeIsDrawnWhenItIsShown() {
        giveSize()
        holder.visibility = View.INVISIBLE
        page.addQuietly(holder)
        assertFalse("the view is shown", box.isShown)
        rest()
        holder.visibility = View.VISIBLE
        assertDrawn()
    }

    @Test
    fun aViewThatWasGoneAndHadNoSizeIsDrawnWhenItIsShown() {
        holder.visibility = View.GONE
        page.addView(holder, FrameLayout.LayoutParams(420, 260))
        rest()
        assertEquals("the native view has no size while it is gone", 0, box.width)
        holder.visibility = View.VISIBLE
        assertDrawn()
    }

    private companion object {
        const val NAME = "ComposeFrame"
    }
}
