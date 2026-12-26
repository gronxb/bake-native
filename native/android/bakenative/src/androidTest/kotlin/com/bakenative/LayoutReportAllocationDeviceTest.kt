package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What it costs Android to tell JavaScript in each frame that an observed box changed: no Java memory (#901). Needs
 * the JNI libraries. The memory of Rust and of JavaScript is not counted, and neither is what Android draws after the
 * frame. The box grows by one dp in each frame, so each frame also moves a view.
 */
class LayoutReportAllocationDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private var sink: Any? = null

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun pressable(view: View): View? =
        if (view.hasOnClickListeners()) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { pressable(g.getChildAt(it)) } }

    /** The first view under [view] that has the size which only the box of the page has. */
    private fun box(view: View, width: Int): View? =
        if (view is BakeView && view.width == width) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { box(g.getChildAt(it), width) } }

    /** Bytes of the main thread for each block of [FRAMES] frames. */
    private class Run(val warmUp: List<Int>, val blocks: List<Int>)

    /** Warms up until one block is at 0 bytes, for [WARM_UP] blocks at most, and then measures [BLOCKS] more. */
    private fun run(name: String, handlers: Int, planted: Boolean = false): Run {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        lateinit var root: BakeNativeRootView
        var boxWidth = 0
        val saved = mutableListOf<Any?>()
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            root.registerModule("Count") { _, args -> saved += args?.toString(); "" }
            val dp = activity.resources.displayMetrics.density
            boxWidth = Math.round(BOX_WIDTH * dp)
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, app(handlers).toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        val warm = IntArray(WARM_UP) { -1 }
        val blocks = IntArray(BLOCKS) { -1 }
        var frame = 0
        var moved = 0
        main {
            val button = checkNotNull(pressable(root))
            val box = checkNotNull(box(root, boxWidth))
            assertTrue(button.performClick()) // saves how often JavaScript was told before the first frame
            val handle = root.nativeHandle
            val start = SystemClock.uptimeMillis().toDouble()
            // One tick is one frame of the transition.
            val tick = Runnable {
                frame += 1
                if (planted) sink = IntArray(2)
                val before = box.height
                assertTrue("the transition runs", root.jniTickMotion(handle, start + frame * 100) > 0)
                if (box.height > before) moved++
            }
            @Suppress("DEPRECATION")
            fun block(): Int {
                Debug.resetThreadAllocSize()
                repeat(FRAMES) { tick.run() }
                return Debug.getThreadAllocSize()
            }
            @Suppress("DEPRECATION")
            Debug.startAllocCounting()
            try {
                var i = 0
                while (i < WARM_UP) {
                    warm[i] = block()
                    if (warm[i++] == 0) break
                }
                for (b in blocks.indices) blocks[b] = block()
            } finally {
                @Suppress("DEPRECATION")
                Debug.stopAllocCounting()
            }
            assertTrue(button.performClick())
            root.destroy()
            activity.finish()
        }
        assertEquals("saved before and after the frames", 2, saved.size)
        val (first, last) = saved.map { Regex("\\d+").find(it.toString())!!.value.toInt() }
        val told = last - first
        val run = Run(warm.filter { it >= 0 }, blocks.asList())
        Log.i("LayoutReport", "$name: warm-up ${run.warmUp}, then ${run.blocks} bytes per $FRAMES frames; the box grew in $moved and told $told times in $frame")
        assertEquals("each frame moves the box by a pixel or more", frame, moved)
        assertEquals("told once in each frame, or never", if (handlers == 0) 0 else frame, told)
        return run
    }

    private fun assertNothing(what: String, run: Run) {
        assertEquals("$what: a block at 0 in the warm-up ${run.warmUp}", 0, run.warmUp.last())
        assertEquals(what, List(BLOCKS) { 0 }, run.blocks)
    }

    @Test fun tellingOfAChangedBoxInEachFrameAllocatesNothing() {
        val unseen = run("nobody observes the box", handlers = 0)
        assertNothing("the frame itself", unseen)
        val seen = run("observed", LAYOUT)
        assertNothing("the frame and the call into JavaScript", seen)
        val control = run("observed, with a planted array", LAYOUT, planted = true)
        assertTrue("the counter sees an array in each frame: ${control.blocks}", control.blocks.all { it >= 16 * FRAMES })
    }

    private companion object {
        const val FRAMES = 200
        const val WARM_UP = 10
        const val BLOCKS = 5
        const val BOX_WIDTH = 100

        /** `HANDLER_PARENT_LAYOUT`, the bit of `onLayout` in React and Octane. */
        const val LAYOUT = 1 shl 22

        /**
         * A box in a parent that hides what does not fit, so the page keeps its size. One dp in each
         * frame of 100 ms: 4,000 frames, and at most ([WARM_UP] + [BLOCKS]) * [FRAMES] = 3,000 are used.
         */
        fun app(handlers: Int) = """
            var root = __bn.root(), clip = __bn.create(0), box = __bn.create(0), button = __bn.create(0), told = 0;
            __bn.handlers(box, $handlers);
            __bn.attr(clip, "style", "height: 100px; overflow: hidden");
            __bn.attr(box, "style", "width: 100px; height: 40px; flex-shrink: 0; transition: height 400s linear");
            __bn.style(button, 4, 20, 0);
            __bn.handlers(button, 1);
            __bn.insert(clip, box, null);
            __bn.insert(root, clip, null);
            __bn.insert(root, button, clip);
            globalThis.__bnDispatch = function (key, type) {
              if (type === "layout" && key === 0) told += 1;
              if (type === "press") __bn.invokeModule("Count", "save", [told]);
              return 0;
            };
            __bn.commit();
            setTimeout(function () {
              __bn.attr(box, "style", "width: 100px; height: 4040px; flex-shrink: 0; transition: height 400s linear");
              __bn.commit();
            }, 5);

        """.trimIndent()
    }
}
