package com.bakenative

import android.app.Activity
import android.view.View
import android.view.ViewGroup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A move of the finger makes no object of ours while a scroller asks what is inside it (#1107).
 *
 * Robolectric can allocate in Android's own methods. So the same questions to the same views are measured without
 * [BakeInnerDrag], and only the difference counts.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w800dp-h1200dp-mdpi")
class InnerDragAllocationTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val bean = allocationCounter()

    @Volatile private var kept: Any? = null
    private var answers = 0

    private fun scroll(limit: Float, inside: View?): BakeScroll = BakeScroll(activity).apply {
        applyFrame(0, 0, 500, 700)
        scrollLimit = BakeScrollLimit { _, horizontal -> if (horizontal) 0f else limit }
        if (inside != null) addView(inside)
    }

    private val field = BakeTextInput(activity, multiline = true).apply { applyFrame(0, 0, 500, 700) }
    private val list = BakeRecyclerList(activity).apply { layout(0, 0, 500, 700) }
    private val inner = scroll(0f, field)
    private val middle = scroll(0f, inner)
    private val page = scroll(8f, middle).also { activity.setContentView(it, ViewGroup.LayoutParams(500, 700)) }

    private fun bytes(turn: () -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                turn()
                i++
            }
        }
        repeat(10) { run(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            run(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        return lowest / 1000.0
    }

    private fun count(answer: Boolean) {
        if (answer) answers++
    }

    /** What Android and the core are asked for a drag up that no view inside the page can follow. */
    private fun questions() {
        count(field.canScrollVertically(1))
        count(inner.canScrollVertically(1))
        count(middle.canScrollVertically(1))
    }

    @Test
    fun aMoveThatNoScrollerInsideFollowsMakesNoObject() {
        val drag = BakeInnerDrag(page)
        drag.down(250f, 600f, field)
        assertEquals("SETUP: nobody can move, so each move asks again", false, drag.takes(250f, 500f))
        val asked = bytes { count(drag.takes(250f, 500f)) }
        val bare = bytes { questions() }
        val planted = bytes {
            count(drag.takes(250f, 500f))
            kept = Any()
        }
        println("a move that nobody follows: $asked B, the same questions alone $bare B, with one object $planted B")
        assertEquals("bytes of one move", 0.0, asked - bare, 0.0)
        assertTrue("SETUP: one object more is seen", planted - asked >= 16.0)
        assertEquals(0, answers)
    }

    @Test
    fun aMoveAfterAScrollerInsideTookTheDragMakesNoObject() {
        inner.scrollLimit = BakeScrollLimit { _, _ -> 500f }
        val drag = BakeInnerDrag(page)
        drag.down(250f, 600f, field)
        assertTrue("SETUP: the scroll view takes it", drag.takes(250f, 500f))
        assertEquals("bytes of one move", 0.0, bytes { count(drag.takes(250f, 400f)) }, 0.0)
    }

    @Test
    fun askingAListMakesNoObject() {
        val drag = BakeInnerDrag(page)
        drag.down(250f, 600f, list)
        val asked = bytes { count(drag.takes(250f, 500f)) }
        val bare = bytes { count(list.canScrollVertically(1)) }
        println("a move over a list without rows: $asked B, the same question alone $bare B")
        assertEquals("bytes of one move", 0.0, asked - bare, 0.0)
    }
}
