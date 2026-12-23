package com.bakenative

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer

/**
 * The core gives a view another place among its siblings, as a pressed look with a transform does
 * under the finger. The view stays in its window: the press, focus and a running scroll go on.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29, 34], qualifiers = "w800dp-h1200dp-mdpi")
class BakePaintPlaceTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val main = shadowOf(Looper.getMainLooper())
    private var clicks = 0
    private var cancels = 0
    private var detached = 0

    init {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        activity.setContentView(root, ViewGroup.LayoutParams(600, 800))
        pass(50)
        root.pageScrollView.applyFrame(0, 0, 600, 800)
    }

    private fun pass(ms: Long) = main.idleFor(Duration.ofMillis(ms))

    private fun place(view: View, top: Int, height: Int, width: Int = 600) {
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, top, width, top + height)
    }

    /** The parents the core moves children in: the page, a box and a scroll view. */
    private fun parents(): Map<String, BakeView> = mapOf(
        "page" to root.pageScrollView,
        "box" to BakePaintGroup(activity),
        "scroll" to BakeScroll(activity),
    ).onEach { (name, parent) ->
        if (name != "page") {
            root.pageScrollView.addView(parent)
            parent.applyFrame(0, if (name == "box") 200 else 400, 600, if (name == "box") 400 else 600)
        }
    }

    /** Three boxes of 50 px, [first] the first of them. */
    private fun fill(parent: BakeView, first: View): List<View> {
        val boxes = listOf(first, BakeView(activity), BakeView(activity))
        boxes.forEachIndexed { index, box ->
            root.host.insertChild(parent, box, index)
            place(box, index * 50, 50)
        }
        first.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = Unit
            override fun onViewDetachedFromWindow(v: View) { detached++ }
        })
        return boxes
    }

    private fun order(parent: ViewGroup, boxes: List<View>) =
        (0 until parent.childCount).map { boxes.indexOf(parent.getChildAt(it)) }.filter { it >= 0 }

    private fun send(action: Int, view: View, dy: Float = 0f) {
        val at = IntArray(2).also(view::getLocationInWindow)
        val now = SystemClock.uptimeMillis()
        val event = MotionEvent.obtain(now, now, action, at[0] + 20f, at[1] + 20f + dy, 0)
        try { activity.window.decorView.dispatchTouchEvent(event) } finally { event.recycle() }
    }

    @Test
    fun aPressGoesOnWhileItsViewChangesPlace() {
        for ((name, parent) in parents()) {
            clicks = 0; cancels = 0; detached = 0
            val pressed = object : BakeView(activity) {
                override fun onTouchEvent(event: MotionEvent): Boolean {
                    if (event.actionMasked == MotionEvent.ACTION_CANCEL) cancels++
                    return super.onTouchEvent(event)
                }
            }
            root.host.setHandlers(pressed, 7L, HANDLER_PRESS)
            pressed.setOnClickListener { clicks++ }
            val boxes = fill(parent, pressed)
            pass(50)
            send(MotionEvent.ACTION_DOWN, pressed)
            pass(120)
            root.host.insertChild(parent, pressed, 2)
            assertEquals(name, listOf(1, 2, 0), order(parent, boxes))
            pass(50)
            send(MotionEvent.ACTION_UP, pressed)
            root.host.insertChild(parent, pressed, 0)
            assertEquals(name, listOf(0, 1, 2), order(parent, boxes))
            pass(50)
            assertEquals("$name: clicks, cancels, detached", listOf(1, 0, 0), listOf(clicks, cancels, detached))
            boxes.forEach { root.host.removeChild(parent, it) }
        }
    }

    /** Android posts the click of a tap. A view that leaves its window before then loses it. */
    @Test
    fun aClickOnItsWayArrives() {
        for ((name, parent) in parents()) {
            assertEquals(name, 1, clicksWhenThePlaceChangesAfterTheLift(parent) { root.host.insertChild(parent, it, 2) })
        }
    }

    private fun clicksWhenThePlaceChangesAfterTheLift(parent: BakeView, change: (View) -> Unit): Int {
        clicks = 0
        val pressed = BakeView(activity)
        root.host.setHandlers(pressed, 7L, HANDLER_PRESS)
        pressed.setOnClickListener { clicks++ }
        val boxes = fill(parent, pressed)
        pass(50)
        send(MotionEvent.ACTION_DOWN, pressed)
        pass(50)
        send(MotionEvent.ACTION_UP, pressed)
        change(pressed)
        pass(50)
        boxes.forEach { root.host.removeChild(parent, it) }
        return clicks
    }

    private class Kept(val order: List<Int>, val focus: Boolean, val scrolled: Int)

    /** Changes the place of a box while a field in it has focus and a scroll view in it coasts. */
    private fun changeWhileCoasting(parent: BakeView, change: (View) -> Unit): Kept {
        detached = 0
        val box = BakeView(activity)
        val boxes = fill(parent, box)
        place(box, 0, 160)
        val field = EditText(activity).also(box::addView)
        place(field, 0, 40, width = 200)
        val scroll = BakeScroll(activity).also(box::addView)
        scroll.applyFrame(0, 40, 600, 160)
        BakeView(activity).also(scroll::addView).applyFrame(0, 0, 600, 40_000)
        send(MotionEvent.ACTION_DOWN, scroll, 90f)
        for (step in 1..5) { pass(8); send(MotionEvent.ACTION_MOVE, scroll, 90f - step * 15f) }
        send(MotionEvent.ACTION_UP, scroll, 15f)
        pass(48)
        field.requestFocus()
        assertTrue(field.isFocused)
        val before = scroll.scrollY
        change(box)
        pass(96)
        return Kept(order(parent, boxes), field.isFocused, scroll.scrollY - before).also {
            boxes.forEach { box -> root.host.removeChild(parent, box) }
        }
    }

    @Test
    fun focusAndARunningScrollGoOn() {
        for ((name, parent) in parents()) {
            val kept = changeWhileCoasting(parent) { root.host.insertChild(parent, it, 2) }
            assertEquals(name, listOf(1, 2, 0), kept.order)
            assertTrue("$name: focus", kept.focus)
            assertTrue("$name: the scroll goes on, ${kept.scrolled}", kept.scrolled > 0)
        }
    }

    /** A `z-index` in a plain wrapper puts the view into another parent of the same window. */
    @Test
    fun aViewThatGetsAnotherParentKeepsTheClickFocusAndScroll() {
        for ((name, parent) in parents()) {
            val other = BakeView(activity)
            root.host.insertChild(parent, other, 0)
            place(other, 0, 200)
            val adopt = { view: View -> root.host.insertChild(other, view, Int.MAX_VALUE) }
            assertEquals(name, 1, clicksWhenThePlaceChangesAfterTheLift(parent, adopt))
            val kept = changeWhileCoasting(parent, adopt)
            assertEquals("$name: focus, detached", listOf(true, 0), listOf(kept.focus, detached))
            assertTrue("$name: the scroll goes on, ${kept.scrolled}", kept.scrolled > 0)
            root.host.removeChild(parent, other)
        }
    }

    /**
     * What the tests above must tell apart. The press itself goes on even then: BakeViewTouchDispatcher
     * holds the view it gave the touch to, and asks only whether that is still its child.
     */
    @Test
    fun aViewThatIsTakenOutLosesTheClickFocusAndScroll() {
        for ((name, parent) in parents()) {
            val takeOut = { view: View ->
                root.host.removeChild(parent, view)
                root.host.insertChild(parent, view, 2)
            }
            assertEquals(name, 0, clicksWhenThePlaceChangesAfterTheLift(parent, takeOut))
            val kept = changeWhileCoasting(parent, takeOut)
            assertEquals(name, listOf(1, 2, 0), kept.order)
            assertEquals("$name: focus, scroll", listOf(false, 0), listOf(kept.focus, kept.scrolled))
        }
    }

    private fun overlay(view: View) = ResolvedOverlaySlot().apply {
        set(view, 0f, 0f, 600f, 50f, isModal = false, explicitLayer = true, trapFocus = false)
    }

    /**
     * An open overlay is in a layer of its own, in the order of the overlay stack. Another place among
     * its siblings leaves it there with its focus, and is the place it takes when the layer is gone.
     */
    @Test
    fun aViewInTheOverlayLayerTakesItsNewPlaceWhenItIsLetDown() {
        for ((name, parent) in parents()) {
            val open = listOf(BakeView(activity), BakeView(activity))
            val boxes = fill(parent, open[0]).toMutableList()
            root.host.insertChild(parent, open[1], 3)
            boxes.add(open[1])
            val layer = BakeView(activity).also(root::addView)
            val records = ArrayList<HoistedOverlayRecord>()
            fun sync(vararg views: View) = reconcileOverlaySlice(
                ArrayList(views.map(::overlay)), 0, views.size, layer, 0, records, ArrayList(), 1f, AndroidOverlayHostOps,
            )
            sync(open[0], open[1])
            val field = EditText(activity).also { open[0].addView(it) }
            place(field, 0, 40)
            field.requestFocus()
            // The two swap in the overlay stack. Open overlays are the last children in the core's order,
            // whose index counts all four.
            root.host.insertChild(parent, open[0], 3)
            sync(open[1], open[0])
            assertEquals("$name: the layer", listOf(3, 0), order(layer, boxes))
            assertEquals("$name: the parent", listOf(1, 2), order(parent, boxes))
            assertTrue("$name: focus", field.isFocused)
            restoreHoistedOverlayList(records, layer)
            assertEquals("$name: let down", listOf(1, 2, 3, 0), order(parent, boxes))
            root.removeView(layer)
            boxes.forEach { root.host.removeChild(parent, it) }
        }
    }

    @Test
    fun aViewBecomesStickyAndChangesPlaceInOneCommit() {
        val scroll = BakeScroll(activity).also(root.pageScrollView::addView)
        scroll.applyFrame(0, 0, 600, 400)
        val boxes = fill(scroll, BakeView(activity))
        BakeView(activity).also(scroll::addView).applyFrame(0, 150, 600, 5000)
        scroll.scrollTo(0, 90)
        for (stickyFirst in listOf(true, false)) {
            val stick = {
                root.host.applySticky(boxes[0], 1, 0f, 0f, 0f, 0f, 0f, 0f, 600f, 50f, 0f, 0f, 600f, 5000f)
            }
            if (stickyFirst) stick()
            root.host.insertChild(scroll, boxes[0], 2)
            if (!stickyFirst) stick()
            assertEquals(listOf(1, 2, 0), order(scroll, boxes))
            assertEquals("sticky first: $stickyFirst", 90f, boxes[0].translationY, 0.5f)
            root.host.insertChild(scroll, boxes[0], 0)
            BakeStickyHelper.setSticky(boxes[0], null)
            assertEquals(listOf(0, 1, 2), order(scroll, boxes))
            assertEquals(0f, boxes[0].translationY, 0.5f)
        }
    }
}
