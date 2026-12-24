package com.bakenative

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.runtime.snapshots.Snapshot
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
        assertEquals("the width of the native view", 400, box.width)
    }

    private fun assertDrawn(content: Int = 40) {
        rest()
        widget.draw(Canvas(Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888)))
        assertEquals("every drawn frame", listOf("400 x 200, content $content"), widget.drawn.distinct())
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

    /** The engine gives a frame to a view that is in the window already, without a layout pass. */
    @Test
    fun aViewThatGetsItsSizeAfterTheAttachIsDrawn() {
        page.addQuietly(holder)
        assertEquals("the native view has no size yet", 0, box.width)
        giveSize()
        assertDrawn()
    }

    @Test
    fun contentThatGrowsAfterAnAttachWithoutALayoutPassIsDrawn() {
        giveSize()
        page.addQuietly(holder)
        assertDrawn()
        widget.drawn.clear()
        widget.contentHeight.value = 80
        Snapshot.sendApplyNotifications()
        rest()
        widget.drawn.clear()
        assertDrawn(content = 80)
    }

    /**
     * The view is attached during a layout, so the frame lays it out before it draws, and the callback
     * for the next frame finds nothing to do. After that the page rests.
     */
    @Test
    fun aStillPageAsksForNoFurtherFrameAfterAnAttach() {
        val looper = shadowOf(Looper.getMainLooper())
        var passes = 0
        val view = View(activity)
        NativeViewPass(view) { passes++ }
        view.layout(0, 0, 400, 200)
        looper.idleFor(Duration.ofSeconds(10))
        val waitingBefore = looper.nextScheduledTaskTime
        val passesAtFrame = mutableListOf<Int>()
        page.addOnLayoutChangeListener(object : View.OnLayoutChangeListener {
            override fun onLayoutChange(v: View, l: Int, t: Int, r: Int, b: Int, ol: Int, ot: Int, or: Int, ob: Int) {
                page.removeOnLayoutChangeListener(this)
                page.addQuietly(view)
                // After the listener of the view, which came with the attach.
                page.viewTreeObserver.addOnPreDrawListener { passesAtFrame.add(passes) }
            }
        })
        page.requestLayout()
        rest()
        assertEquals("the first frame draws the view laid out", 1, passesAtFrame.firstOrNull())
        passesAtFrame.clear()
        looper.idleFor(Duration.ofSeconds(5))
        assertEquals("frames of the still page", 0, passesAtFrame.size)
        assertEquals("layouts of the view", 1, passes)
        assertEquals("the next task that waits", waitingBefore, looper.nextScheduledTaskTime)
    }

    private companion object {
        const val NAME = "ComposeFrame"
    }
}
