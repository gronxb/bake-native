package com.bakenative

import android.content.Context
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A list sends its request to every view around it while the finger moves. Passing it on makes no object of ours.
 * Robolectric can allocate in Android's own methods, so two plain Android groups are measured in the same way.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class TouchRequestAllocationTest {
    private class Host(context: Context) : FrameLayout(context) {
        var heard = 0

        override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
            heard++
        }
    }

    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    /** The bytes of one [work]; the lowest of five rounds counts. */
    private inline fun bytes(work: () -> Unit): Double {
        repeat(5_000) { work() }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            repeat(1_000) { work() }
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest / 1_000.0
    }

    @Test
    fun passingARequestOnMakesNoObject() {
        val context = RuntimeEnvironment.getApplication()
        val bareHost = Host(context)
        val bareInner = FrameLayout(context)
        bareHost.addView(FrameLayout(context).apply { addView(bareInner) })
        val bare = bytes {
            bareInner.requestDisallowInterceptTouchEvent(true)
            bareInner.requestDisallowInterceptTouchEvent(false)
        }
        val host = Host(context)
        val inner = BakeView(context)
        host.addView(BakeView(context).apply { addView(inner) })
        val each = bytes {
            inner.requestDisallowInterceptTouchEvent(true)
            inner.requestDisallowInterceptTouchEvent(false)
        }
        assertEquals("SETUP: the host hears each change", 20_000, host.heard)
        assertEquals("SETUP: the bare host hears each change", 20_000, bareHost.heard)
        val planted = bytes {
            inner.requestDisallowInterceptTouchEvent(true)
            inner.requestDisallowInterceptTouchEvent(false)
            kept = Any()
        }
        assertEquals("SETUP: one object of 16 B is seen", 16.0, planted - each, 0.5)
        assertTrue("bytes for a request and its end: $each, in plain Android groups $bare", each <= bare + 0.5)
    }
}
