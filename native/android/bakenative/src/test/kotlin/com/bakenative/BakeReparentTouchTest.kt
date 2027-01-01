package com.bakenative

import android.app.Activity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A box that changes its place in the paint order gets another parent view. Its touch goes on. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeReparentTouchTest {
    private val seen = mutableListOf<String>()
    private lateinit var activity: Activity
    private lateinit var content: FrameLayout
    private lateinit var root: BakeView
    private lateinit var wrapper: BakeView
    private lateinit var box: BakeView

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        content = FrameLayout(activity)
        root = BakeView(activity)
        wrapper = BakeView(activity)
        box = BakeView(activity)
        root.addView(wrapper)
        wrapper.addView(box)
        content.addView(root)
        activity.setContentView(content)
        root.applyFrame(0, 0, 300, 300)
        wrapper.applyFrame(20, 30, 220, 230)
        box.applyFrame(10, 10, 110, 110)
        box.setOnTouchListener { _, ev ->
            seen += "${MotionEvent.actionToString(ev.actionMasked)} ${ev.x.toInt()},${ev.y.toInt()}"
            true
        }
    }

    private fun send(action: Int, x: Float, y: Float) {
        val ev = MotionEvent.obtain(100L, 110L, action, x, y, 0)
        try {
            root.dispatchTouchEvent(ev)
        } finally {
            ev.recycle()
        }
    }

    private fun lift() {
        root.adopt(box, wrapper, 1)
        box.applyFrame(30, 40, 130, 140)
    }

    private fun assertDropped() {
        send(MotionEvent.ACTION_MOVE, 60f, 70f)
        send(MotionEvent.ACTION_UP, 60f, 70f)
        assertEquals(listOf("ACTION_DOWN 20,20"), seen)
    }

    @Test
    fun aBoxLiftedOutOfItsWrapperKeepsTheTouch() {
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        lift()
        send(MotionEvent.ACTION_MOVE, 60f, 75f)
        send(MotionEvent.ACTION_UP, 65f, 80f)
        assertEquals(listOf("ACTION_DOWN 20,20", "ACTION_MOVE 30,35", "ACTION_UP 35,40"), seen)
    }

    @Test
    fun aBoxThatGoesBackIntoItsWrapperKeepsTheTouch() {
        lift()
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        wrapper.adopt(box, root, 0)
        box.applyFrame(10, 10, 110, 110)
        send(MotionEvent.ACTION_MOVE, 60f, 75f)
        send(MotionEvent.ACTION_CANCEL, 65f, 80f)
        assertEquals(listOf("ACTION_DOWN 20,20", "ACTION_MOVE 30,35", "ACTION_CANCEL 35,40"), seen)
    }

    @Test
    fun theCoordinatesFollowTheTransformsAndScrollOffsetsOfBothParents() {
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        lift()
        // The old wrapper moves too, but the box is no longer in it.
        wrapper.translationX = 40f
        root.scrollTo(0, 10)
        box.pivotX = 0f
        box.pivotY = 0f
        box.scaleX = 2f
        box.scaleY = 2f
        // In root: (60 - 30) / 2 and (70 + 10 - 40) / 2.
        send(MotionEvent.ACTION_MOVE, 60f, 70f)
        assertEquals("ACTION_MOVE 15,20", seen.last())
    }

    @Test
    fun aNewTouchCancelsTheMovedBox() {
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        lift()
        send(MotionEvent.ACTION_DOWN, 290f, 290f)
        assertEquals(listOf("ACTION_DOWN 20,20"), seen.take(1))
        assertEquals("ACTION_CANCEL", seen[1].substringBefore(' '))
        assertEquals(2, seen.size)
    }

    @Test
    fun aBoxThatLeftTheRootLosesTheTouch() {
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        wrapper.removeView(box)
        assertDropped()
    }

    @Test
    fun aBoxInAnotherRootLosesTheTouch() {
        BakeNativeRootView.skipNativeInitForTest = true
        val other = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        content.addView(other)
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        wrapper.removeView(box)
        other.addView(box)
        assertDropped()
    }

    @Test
    fun aMovedBoxThatIsNotShownLosesTheTouch() {
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        lift()
        box.visibility = View.INVISIBLE
        assertDropped()
    }

    @Test
    fun aBoxThatMovedIntoAListLosesTheTouch() {
        val list = BakeRecyclerList(activity)
        val row = BakeView(activity)
        root.addView(list)
        send(MotionEvent.ACTION_DOWN, 50f, 60f)
        wrapper.removeView(box)
        row.addView(box)
        // A row without an adapter: only its place in the tree matters here.
        list.addView(row, RecyclerView.LayoutParams(100, 100))
        assertDropped()
    }
}
