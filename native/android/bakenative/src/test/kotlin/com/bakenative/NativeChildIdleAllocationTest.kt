package com.bakenative

import android.view.ViewTreeObserver
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** 50 native views that have asked once keep their listener. A frame in which none of them asks must be free. */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithViews::class],
    instrumentedPackages = ["com.bakenative"],
)
class NativeChildIdleAllocationTest : NativeChildTest() {
    private val bean = allocationCounter()

    private fun frames(observer: ViewTreeObserver, count: Int) {
        var frame = 0
        while (frame < count) {
            observer.dispatchOnPreDraw()
            frame++
        }
    }

    /** The smallest of five rounds in bytes and ns for each frame: the compiler of the JVM allocates too. */
    private fun cost(observer: ViewTreeObserver): Pair<Long, Long> {
        frames(observer, 50_000)
        var bytes = Long.MAX_VALUE
        var time = Long.MAX_VALUE
        repeat(5) {
            val startBytes = bean.currentThreadAllocatedBytes
            val start = System.nanoTime()
            frames(observer, FRAMES)
            time = minOf(time, (System.nanoTime() - start) / FRAMES)
            bytes = minOf(bytes, (bean.currentThreadAllocatedBytes - startBytes) / FRAMES)
        }
        return bytes to time
    }

    @Test
    fun aFrameWithoutARequestAllocatesNothingForFiftyViews() {
        val widgets = mutableListOf<GrowingWidget>()
        create {}
        attach()
        load()
        rest()
        val observer = root.viewTreeObserver
        // Before the first native view: each one listens from the moment it is in the window.
        val without = cost(observer)
        views.commit {
            for (id in 10L until 10L + VIEWS) {
                views.createView(id, HostNodeKind.Custom, typeId)
                widgets += widget
                views.insertChild(1L, id, widgets.size - 1)
                views.setFrame(id, 0f, 0f, 200f, 100f)
            }
        }
        rest()
        widgets.forEach { it.grow(80) }
        rest()
        assertTrue("every view was laid out", widgets.all { it.child.height == 80 })
        widgets.forEach { it.startCounting() }
        val with = cost(observer)
        println("idle frame, bytes and ns (JVM): without native views $without, with $VIEWS $with")
        assertEquals("bytes for each frame", without.first, with.first)
        assertEquals("measures", 0, widgets.sumOf { it.measures })
    }

    private companion object {
        const val VIEWS = 50
        const val FRAMES = 10_000
    }
}
