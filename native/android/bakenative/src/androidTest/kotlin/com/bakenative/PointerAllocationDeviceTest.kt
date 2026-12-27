package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Debug
import android.view.MotionEvent
import android.view.View
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the host's installed listeners add to the one existing press callback. The event objects are reused.
 * Excludes platform dispatch, JNI and the app. LiftedPointerDeviceTest drives those parts too.
 */
class PointerAllocationDeviceTest {
    private class Box(activity: Activity) : BakeView(activity) {
        var touch: View.OnTouchListener? = null
        var click: View.OnClickListener? = null
        override fun setOnTouchListener(l: View.OnTouchListener?) {
            super.setOnTouchListener(l)
            touch = l
        }
        override fun setOnClickListener(l: View.OnClickListener?) {
            super.setOnClickListener(l)
            click = l
        }
    }

    @Test fun anOrdinaryTapAddsNoBytesToThePressCallback() = measure(HANDLER_PRESS)
    @Test fun aRelayedTapAddsNoBytesToThePressCallback() = measure(HANDLER_PRESS or HOST_PRESS_RELAY)
    @Test fun aPointerChildAddsNoBytesToThePointerAndPressCallbacks() =
        measure(HANDLER_PRESS or HOST_PRESS_RELAY, pointerChild = true)

    @Suppress("DEPRECATION")
    private fun measure(mask: Int, pointerChild: Boolean = false) {
        val inst = InstrumentationRegistry.getInstrumentation()
        val activity = inst.startActivitySync(
            Intent(inst.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val id = 0x100000001L // Outside the Long cache, like a live node.
        val bytes = IntArray(10)
        var presses = 0
        var error: Throwable? = null
        inst.runOnMainSync {
            val down = MotionEvent.obtain(100, 100, MotionEvent.ACTION_DOWN, 20f, 20f, 0)
            val move = MotionEvent.obtain(100, 105, MotionEvent.ACTION_MOVE, 21f, 20f, 0)
            val up = MotionEvent.obtain(100, 110, MotionEvent.ACTION_UP, 21f, 20f, 0)
            try {
                val host = BakeViewHost(activity, { node, type, _, _ ->
                    if (node == id && type == "press") presses++
                }, {}, { _, _ -> }, { _, _, _, _, _ -> })
                val box = Box(activity)
                activity.setContentView(box)
                box.applyFrame(0, 0, 100, 100)
                host.setHandlers(box, id, mask)
                val childId = id + 1
                val target = if (pointerChild) Box(activity).also {
                    box.addView(it)
                    it.applyFrame(0, 0, 100, 100)
                    host.setHandlers(it, childId, HANDLER_POINTER)
                } else box
                val listener = checkNotNull(target.touch)
                fun block(tap: Boolean): Int {
                    Debug.resetThreadAllocSize()
                    repeat(200) {
                        if (tap) {
                            listener.onTouch(target, down)
                            listener.onTouch(target, move)
                            if (!listener.onTouch(target, up)) checkNotNull(target.click).onClick(target)
                        } else {
                            if (pointerChild) {
                                host.dispatchPointerTouchEvent(target, down, childId)
                                host.dispatchPointerTouchEvent(target, move, childId)
                                host.dispatchPointerTouchEvent(target, up, childId)
                            }
                            host.onDispatchEvent(id, "press", 0.0, null)
                        }
                    }
                    return Debug.getThreadAllocSize()
                }
                Debug.startAllocCounting()
                try {
                    repeat(10) { block(false); block(true) }
                    for (i in bytes.indices) bytes[i] = block(i % 2 == 1)
                } finally {
                    Debug.stopAllocCounting()
                }
            } catch (failure: Throwable) {
                error = failure
            } finally {
                down.recycle()
                move.recycle()
                up.recycle()
                activity.finish()
            }
        }
        error?.let { throw it }
        assertEquals("one press per tap or direct callback", 30 * 200, presses)
        assertTrue("SETUP: counter sees the callback arguments", bytes[0] > 0)
        for (i in bytes.indices step 2) assertEquals("extra bytes in block ${i / 2}", 0, bytes[i + 1] - bytes[i])
    }
}
