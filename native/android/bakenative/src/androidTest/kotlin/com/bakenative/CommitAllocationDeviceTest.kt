package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What a commit that moves views costs Android: no Java memory once it is warm, for a commit of JavaScript and for a
 * frame of an animation. Needs the JNI libraries. Android's own counter sees the objects of the main thread only: the
 * memory of Rust and of JavaScript is not counted, and neither is what Android draws after the commit.
 */
class CommitAllocationDeviceTest {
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

    /** Bytes for each block of [COMMITS] commits. */
    private class Run(val warmUp: List<Int>, val blocks: List<Int>)

    /** Warms up until one block is at 0 bytes, for [WARM_UP] blocks at most, and then measures [BLOCKS] more. */
    private fun run(name: String, start: String, planted: Boolean = false, commit: (BakeNativeRootView, View, Int) -> Unit): Run {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        lateinit var root: BakeNativeRootView
        var boxWidth = 0
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            val dp = activity.resources.displayMetrics.density
            boxWidth = Math.round(BOX_WIDTH * dp)
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, (PAGE + start).toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        val warm = IntArray(WARM_UP) { -1 }
        val blocks = IntArray(BLOCKS) { -1 }
        var moved = 0
        var done = 0
        main {
            val button = checkNotNull(pressable(root))
            val box = checkNotNull(box(root, boxWidth))
            @Suppress("DEPRECATION")
            fun block(): Int {
                Debug.resetThreadAllocSize()
                repeat(COMMITS) {
                    val before = box.height
                    if (planted) sink = IntArray(2)
                    commit(root, button, ++done)
                    if (box.height != before) moved++
                }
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
            root.destroy()
            activity.finish()
        }
        val run = Run(warm.filter { it >= 0 }, blocks.asList())
        Log.i("CommitAlloc", "$name: warm-up ${run.warmUp}, then ${run.blocks} bytes per $COMMITS commits; the box changed in $moved of $done")
        assertEquals("each commit moves the box", done, moved)
        return run
    }

    private fun assertNothing(what: String, run: Run) {
        assertEquals("$what: a block at 0 in the warm-up ${run.warmUp}", 0, run.warmUp.last())
        assertEquals(what, List(BLOCKS) { 0 }, run.blocks)
    }

    @Test fun aCommitOfJavaScriptAllocatesNothing() =
        assertNothing("a commit of JavaScript", run("press", "") { _, button, _ -> button.performClick() })

    @Test fun aFrameOfAnAnimationAllocatesNothing() {
        val start = SystemClock.uptimeMillis()
        assertNothing("a frame of an animation", run("animation", GROW) { root, _, n -> frame(root, start, n) })
    }

    @Test fun theCounterSeesAnArrayInEachCommit() {
        val start = SystemClock.uptimeMillis()
        val run = run("animation, with a planted array", GROW, planted = true) { root, _, n -> frame(root, start, n) }
        assertTrue("16 bytes or more in each commit: ${run.blocks}", run.blocks.all { it >= 16 * COMMITS })
    }

    /** What Android's callback for the next frame does, without the wait for it. */
    private fun frame(root: BakeNativeRootView, start: Long, n: Int) {
        root.motionFrameCallback.doFrame((start + 1000 + n * 100L) * 1_000_000)
        Choreographer.getInstance().removeFrameCallback(root.motionFrameCallback)
    }

    private companion object {
        const val COMMITS = 200
        const val WARM_UP = 10
        const val BLOCKS = 5
        const val BOX_WIDTH = 100

        /** A box in a parent that hides what does not fit, so the page keeps its size. A press changes the box. */
        val PAGE = """
            var root = __bn.root(), clip = __bn.create(0), box = __bn.create(0), button = __bn.create(0), odd = false;
            __bn.attr(clip, "style", "height: 100px; overflow: hidden");
            __bn.attr(box, "style", "width: 100px; height: 20px; flex-shrink: 0; transition: height 400s linear");
            __bn.style(button, 4, 20, 0);
            __bn.handlers(button, 1);
            __bn.insert(clip, box, null);
            __bn.insert(root, clip, null);
            __bn.insert(root, button, clip);
            globalThis.__bnDispatch = function (key, type) {
              if (type !== "press") return 0;
              odd = !odd;
              __bn.attr(box, "style", odd
                ? "width: 100px; height: 60px; flex-shrink: 0; background-color: #ff0000; opacity: 0.5"
                : "width: 100px; height: 20px; flex-shrink: 0; background-color: #0000ff; opacity: 1");
              __bn.commit();
              return 0;
            };
            __bn.commit();

        """.trimIndent()

        /** One dp in each frame of 100 ms. */
        val GROW = """
            setTimeout(function () {
              __bn.attr(box, "style", "width: 100px; height: 4020px; flex-shrink: 0; transition: height 400s linear");
              __bn.commit();
            }, 5);
        """.trimIndent()
    }
}
