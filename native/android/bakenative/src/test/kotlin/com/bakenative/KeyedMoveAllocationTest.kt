package com.bakenative

import android.app.Activity
import android.content.Context
import com.sun.management.ThreadMXBean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.lang.management.ManagementFactory

/**
 * A row that moves, under its parent or to another one, costs no allocation of ours, with the focus in
 * it and without. Robolectric allocates in Android's own methods (56 B for one `invalidate()`), so the
 * bare Android calls of a move are measured in the same way, and the host may not add a byte to them.
 * The compiler can remove an allocation inside those methods in one of the two loops, so fewer bytes
 * are fine, and the lowest of some rounds counts. An object of ours is in every round.
 * One more object is therefore looked for in the host's own number, not in Android's.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KeyedMoveAllocationTest {
    /** Only the Android calls that any move without a window detach needs. */
    private class BareGroup(context: Context) : BakeView(context) {
        fun take(child: BakeView, from: BareGroup, focused: Boolean) {
            from.detachViewFromParent(child)
            if (focused) from.clearChildFocus(child)
            from.invalidate()
            attachViewToParent(child, 0, child.layoutParams)
            if (focused) requestChildFocus(child, child.getChildAt(0))
            invalidate()
        }

        fun reorder(child: BakeView, index: Int) {
            detachViewFromParent(child)
            attachViewToParent(child, index, child.layoutParams)
            invalidate()
        }
    }

    private enum class Mover { ANDROID, HOST, HOST_AND_ONE_OBJECT }

    @Volatile private var kept: Any? = null

    private val bean = ManagementFactory.getThreadMXBean() as ThreadMXBean

    private fun bytesPerMove(focused: Boolean, sameParent: Boolean, mover: Mover): Double {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val page = BakeScroll(activity)
        val groups = Array(2) { BareGroup(activity) }
        val row = BakePaintGroup(activity)
        val field = BakeTextInput(activity)
        activity.setContentView(page)
        groups.forEach(page::addView)
        groups[0].addView(row)
        if (sameParent) groups[0].addView(BakePaintGroup(activity))
        row.addView(field)
        field.layout(0, 0, 400, 80)
        if (focused) assertTrue(field.requestFocus())
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        fun move(count: Int) {
            var i = 0
            while (i < count) {
                val to = (i + 1) and 1
                val parent = groups[if (sameParent) 0 else to]
                val index = if (sameParent) to else 0
                if (mover != Mover.ANDROID) host.insertChild(parent, row, index)
                else if (sameParent) parent.reorder(row, index)
                else parent.take(row, groups[1 - to], focused)
                if (mover == Mover.HOST_AND_ONE_OBJECT) kept = Any()
                i++
            }
        }
        repeat(10) { move(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            move(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        assertSame(groups[0], row.parent)
        assertEquals(focused, field.isFocused)
        return lowest / 1000.0
    }

    private fun check(sameParent: Boolean) {
        for (focused in listOf(false, true)) {
            val android = bytesPerMove(focused, sameParent, Mover.ANDROID)
            val ours = bytesPerMove(focused, sameParent, Mover.HOST)
            val more = bytesPerMove(focused, sameParent, Mover.HOST_AND_ONE_OBJECT)
            val measured = "sameParent=$sameParent focused=$focused: Android $android B, host $ours B, host and one object $more B"
            println("keyed move, $measured")
            assertTrue("The host adds ${ours - android} B to one move, $measured", ours <= android)
            assertTrue("One object of 16 B in each move must be seen, $measured", more >= ours + 16)
        }
    }

    @Test
    fun aMoveToAnotherParentAddsNoAllocation() = check(sameParent = false)

    @Test
    fun aMoveUnderTheSameParentAddsNoAllocation() = check(sameParent = true)
}
