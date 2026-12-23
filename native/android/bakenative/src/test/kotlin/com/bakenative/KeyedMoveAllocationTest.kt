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
 * A row that moves between two parents costs no allocation of ours, with the focus in it and without.
 * Robolectric allocates in Android's own methods (56 B for one `invalidate()`), so the bare Android
 * calls of a move are measured in the same way, and the host may not add a byte to them.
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
    }

    private val bean = ManagementFactory.getThreadMXBean() as ThreadMXBean

    private fun bytesPerMove(focused: Boolean, bare: Boolean): Double {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val page = BakeScroll(activity)
        val groups = Array(2) { BareGroup(activity) }
        val row = BakePaintGroup(activity)
        val field = BakeTextInput(activity)
        activity.setContentView(page)
        groups.forEach(page::addView)
        groups[0].addView(row)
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
                if (bare) groups[to].take(row, groups[1 - to], focused) else host.insertChild(groups[to], row, 0)
                i++
            }
        }
        repeat(10) { move(10_000) }
        val start = bean.currentThreadAllocatedBytes
        move(1_000)
        val bytes = bean.currentThreadAllocatedBytes - start
        assertSame(groups[0], row.parent)
        assertEquals(focused, field.isFocused)
        return bytes / 1000.0
    }

    @Test
    fun aMoveToAnotherParentAddsNoAllocation() {
        for (focused in listOf(false, true)) {
            val android = bytesPerMove(focused, bare = true)
            val ours = bytesPerMove(focused, bare = false)
            println("keyed move, focused=$focused: Android $android B, host $ours B")
            assertEquals("Bytes that the host adds to one move, focused=$focused", 0.0, ours - android, 0.0)
        }
    }
}
