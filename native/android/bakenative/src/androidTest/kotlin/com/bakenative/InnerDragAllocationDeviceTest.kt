package com.bakenative

import android.os.Debug
import android.util.Log
import android.view.View
import android.view.View.MeasureSpec
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * The questions of `InnerDragAllocationTest` with Android's own methods: a move of the finger makes no object while each
 * scroller asks what is inside it (#1107). On the host tests a multi-line field costs 112 B for its answer.
 */
class InnerDragAllocationDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private var sink: Any? = null
    private var yes = 0

    private fun scroll(limit: Float, inside: View) = BakeScroll(instrumentation.targetContext).apply {
        applyFrame(0, 0, 500, 700)
        scrollLimit = BakeScrollLimit { _, horizontal -> if (horizontal) 0f else limit }
        addView(inside)
    }

    /** The bytes of each of [BLOCKS] blocks of [MOVES] moves, after [WARM_UP] blocks that are not judged. */
    @Suppress("DEPRECATION")
    private fun bytes(name: String, planted: Boolean = false, move: () -> Boolean): List<Int> {
        val all = IntArray(WARM_UP + BLOCKS)
        Debug.startAllocCounting()
        try {
            for (block in all.indices) {
                Debug.resetThreadAllocSize()
                var i = 0
                while (i < MOVES) {
                    if (planted) sink = Any()
                    if (move()) yes++
                    i++
                }
                all[block] = Debug.getThreadAllocSize()
            }
        } finally {
            Debug.stopAllocCounting()
        }
        Log.i("InnerDragAlloc", "$name: ${all.asList()} bytes per $MOVES moves, the last $BLOCKS count")
        return all.drop(WARM_UP)
    }

    @Test
    fun aMoveThatNoScrollerInsideFollowsMakesNoObject() = instrumentation.runOnMainSync {
        val context = instrumentation.targetContext
        val field = BakeTextInput(context, multiline = true).apply {
            setText("some words")
            measure(MeasureSpec.makeMeasureSpec(500, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(700, MeasureSpec.EXACTLY))
            layout(0, 0, 500, 700)
        }
        val page = scroll(8f, scroll(0f, scroll(0f, field)))
        val drag = BakeInnerDrag(page)
        drag.down(250f, 600f, field)
        assertFalse("SETUP: nobody can move, so each move asks again", drag.takes(250f, 100f))
        val none = List(BLOCKS) { 0 }
        assertEquals("the field alone", none, bytes("the field alone") { field.canScrollVertically(1) })
        assertEquals("a move", none, bytes("a move") { drag.takes(250f, 100f) })
        val planted = bytes("a move with one object", planted = true) { drag.takes(250f, 100f) }
        assertEquals("SETUP: one object for each move is seen: $planted", true, planted.all { it >= 8 * MOVES })
        assertEquals("SETUP: nobody said yes", 0, yes)
    }

    private companion object {
        const val WARM_UP = 5
        const val BLOCKS = 5
        const val MOVES = 1_000
    }
}
