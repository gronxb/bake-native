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
 * the JNI libraries. The memory of Rust and of JavaScript is not counted.
 */
class LayoutReportAllocationDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private var sink: Any? = null

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun pressable(view: View): View? =
        if (view.hasOnClickListeners()) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { pressable(g.getChildAt(it)) } }

    /** Bytes of the main thread for [FRAMES] frames after as many to warm up, and how often JavaScript was told. */
    private fun frames(name: String, handlers: Int, planted: Boolean = false): Pair<Int, Int> {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        lateinit var root: BakeNativeRootView
        val saved = mutableListOf<Any?>()
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            root.registerModule("Count") { _, args -> saved += args?.toString(); "" }
            val dp = activity.resources.displayMetrics.density
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, app(handlers).toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        var bytes = -1
        main {
            val handle = root.nativeHandle
            val start = SystemClock.uptimeMillis().toDouble()
            var frame = 0
            // One tick is one frame of the transition, and the box grows by 2 dp in it.
            val tick = Runnable {
                frame += 1
                if (planted) sink = IntArray(2)
                assertTrue("the transition runs", root.jniTickMotion(handle, start + frame * 100) > 0)
            }
            repeat(FRAMES) { tick.run() }
            @Suppress("DEPRECATION")
            Debug.startAllocCounting()
            try {
                Debug.resetThreadAllocSize()
                repeat(FRAMES) { tick.run() }
                @Suppress("DEPRECATION")
                bytes = Debug.getThreadAllocSize()
            } finally {
                @Suppress("DEPRECATION")
                Debug.stopAllocCounting()
            }
            assertTrue(checkNotNull(pressable(root)).performClick())
            root.destroy()
            activity.finish()
        }
        val told = Regex("\\d+").find(saved.single().toString())!!.value.toInt()
        Log.i("LayoutReport", "$name: $bytes bytes in $FRAMES frames, told $told times")
        return bytes to told
    }

    @Test fun tellingOfAChangedBoxInEachFrameAllocatesNothing() {
        val (unseen, never) = frames("nobody observes the box", handlers = 0)
        assertEquals("nobody asked", 0, never)
        val (seen, told) = frames("observed", LAYOUT)
        assertTrue("told in each frame: $told", told >= 2 * FRAMES)
        val (control, _) = frames("observed, with a planted array", LAYOUT, planted = true)
        assertTrue("the counter sees an array in each frame: $control", control - seen >= 16 * FRAMES)
        assertEquals("the frame itself", 0, unseen)
        assertEquals("the frame and the call into JavaScript", 0, seen)
    }

    private companion object {
        const val FRAMES = 200

        /** `HANDLER_PARENT_LAYOUT`, the bit of `onLayout` in React and Octane. */
        const val LAYOUT = 1 shl 22

        fun app(handlers: Int) = """
            var root = __bn.root(), box = __bn.create(0), button = __bn.create(0), told = 0;
            __bn.handlers(box, $handlers);
            __bn.attr(box, "style", "height: 20px; transition: height 100s linear");
            __bn.style(button, 4, 20, 0);
            __bn.handlers(button, 1);
            __bn.insert(root, box, null);
            __bn.insert(root, button, box);
            globalThis.__bnDispatch = function (key, type) {
              if (type === "layout" && key === 0) told += 1;
              if (type === "press") __bn.invokeModule("Count", "save", [told]);
              return 0;
            };
            __bn.commit();
            setTimeout(function () {
              __bn.attr(box, "style", "height: 2020px; transition: height 100s linear");
              __bn.commit();
            }, 5);

        """.trimIndent()
    }
}
