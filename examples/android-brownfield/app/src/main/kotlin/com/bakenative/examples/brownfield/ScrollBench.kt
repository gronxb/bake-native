package com.bakenative.examples.brownfield

import android.app.Activity
import android.os.Debug
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Choreographer
import android.view.FrameMetrics
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.ViewTreeObserver
import androidx.core.view.ScrollingView
import com.bakenative.BakeBenchCounts
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Test branch only, for tools/android-bench/scroll/run.mjs: moves the list of tests/scroll/bench by half a row in each frame, without a
 * finger and without momentum, and logs what a frame costs (tag `ScrollBench`). Every run does the same work: [FRAMES] frames, half as many rows.
 * Afterwards it times the two sticky headers alone. Each time comes with how often the changed code ran in it, from [BakeBenchCounts].
 */
class ScrollBench(private val activity: Activity) :
    Choreographer.FrameCallback, Window.OnFrameMetricsAvailableListener, ViewTreeObserver.OnPreDrawListener {
    private val thread = HandlerThread("ScrollBench").apply { start() }
    private val metrics = ArrayList<LongArray>(WARM_UP + FRAMES)
    private lateinit var page: ViewGroup
    private lateinit var ordinary: ViewGroup
    private lateinit var list: ViewGroup
    private var lost = 0
    private var frame = 0
    private var stepPx = 0
    private var fromPx = 0
    private var fromVsync = 0L
    private var fromCpu = 0L

    /** Runs of the changed code in scrollBy, in measuring and layout, in drawing, and in the main thread's whole time. */
    private val runs = LongArray(4)
    private var seen = 0
    private val planted = activity.packageName.endsWith(".plant")
    private var plantedFrames = 0
    private var plantedCpu = 0L
    private var startText = 0
    private var startMatrix = 0
    private var startOpacity = 0
    private val main = Handler(activity.mainLooper)
    private val afterDrawing = Runnable { count(2) }

    fun start() {
        check(android.os.Build.VERSION.SDK_INT == 34) { "Use only on the assigned API 34 emulator" }
        activity.window.decorView.postDelayed({
            val scrolling = scrollable(activity.window.decorView)
            val inner = scrolling.lastOrNull { it is ScrollingView }
            // The document can scroll by its own margin. It holds the two pages, and is not one of them.
            val outer = scrolling.filter { it !is ScrollingView && scrollable(it).none { inside -> inside !== it && inside !is ScrollingView } }
            if (inner == null || outer.size != 2) return@postDelayed Log.i(TAG, "FAILED not a list and two pages: $scrolling").let {}
            list = inner
            page = outer[0]
            ordinary = outer[1]
            activity.window.decorView.viewTreeObserver.addOnPreDrawListener(this)
            stepPx = (32 * activity.resources.displayMetrics.density).roundToInt()
            activity.window.addOnFrameMetricsAvailableListener(this, Handler(thread.looper))
            Choreographer.getInstance().postFrameCallback(this)
        }, 2000)
    }

    /** Gives the runs since the last call to [part], or only to the whole. */
    private fun count(part: Int) {
        val now = BakeBenchCounts.run { text + matrix + opacity }
        if (part < 3) runs[part] += (now - seen).toLong()
        runs[3] += (now - seen).toLong()
        seen = now
    }

    /** Layout is done, and drawing begins. What comes first in the queue then runs right after the drawing. */
    override fun onPreDraw(): Boolean {
        count(1)
        main.postAtFrontOfQueue(afterDrawing)
        return true
    }

    override fun doFrame(vsync: Long) {
        count(3)
        if (frame == WARM_UP) {
            fromVsync = vsync
            fromPx = offset()
            runs.fill(0)
            startText = BakeBenchCounts.text
            startMatrix = BakeBenchCounts.matrix
            startOpacity = BakeBenchCounts.opacity
            fromCpu = Debug.threadCpuTimeNanos()
        }
        if (frame == WARM_UP + FRAMES) return finish(vsync, Debug.threadCpuTimeNanos() - fromCpu, offset() - fromPx)
        list.scrollBy(0, stepPx)
        // The frame callback runs inside FrameMetrics.ANIMATION_DURATION. Burn CPU, never sleep.
        if (planted && frame >= WARM_UP) {
            val start = Debug.threadCpuTimeNanos()
            check(start > 0) { "UI thread CPU clock unavailable" }
            val deadline = System.nanoTime() + 1_000_000_000L
            var elapsed: Long
            do {
                check(System.nanoTime() < deadline) { "UI thread CPU clock did not advance" }
                elapsed = Debug.threadCpuTimeNanos() - start
            } while (elapsed < 2_000_000L)
            plantedFrames++
            plantedCpu += elapsed
        }
        // Up and down over 32 frames, so the pages never reach an end.
        val y = (16 - abs(frame % 32 - 16)) * stepPx / 8
        page.scrollTo(0, y)
        ordinary.scrollTo(0, y)
        count(0)
        frame++
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun onFrameMetricsAvailable(window: Window, now: FrameMetrics, dropped: Int) {
        val row = LongArray(PARTS.size + 1) { i -> now.getMetric(if (i == 0) FrameMetrics.INTENDED_VSYNC_TIMESTAMP else PARTS[i - 1].second) }
        synchronized(metrics) {
            metrics += row
            lost += dropped
        }
    }

    private fun offset() = (list as ScrollingView).computeVerticalScrollOffset()

    private fun finish(toVsync: Long, cpuNs: Long, movedPx: Int) {
        activity.window.decorView.viewTreeObserver.removeOnPreDrawListener(this)
        val counted = runs.copyOf()
        val text = BakeBenchCounts.text - startText
        val matrix = BakeBenchCounts.matrix - startMatrix
        val opacity = BakeBenchCounts.opacity - startOpacity
        Log.i(TAG, "CALLS text=$text matrix=$matrix opacity=$opacity")
        Log.i(TAG, "PLANT frames=$plantedFrames cpuNs=$plantedCpu")
        // The last frames are reported after they were drawn.
        list.postDelayed({
            activity.window.removeOnFrameMetricsAvailableListener(this)
            val (frames, dropped) = synchronized(metrics) {
                metrics.filter { it[0] in fromVsync until toVsync } to lost
            }
            Log.i(TAG, "SAMPLE frames=${frames.size} dropped=$dropped distance=$movedPx step=$stepPx cpuNs=$cpuNs")
            when {
                abs(movedPx - FRAMES * stepPx) > 2 * stepPx -> Log.i(TAG, "FAILED the list moved $movedPx px instead of ${FRAMES * stepPx}")
                dropped > 0 || abs(frames.size - FRAMES) > 3 -> Log.i(TAG, "FAILED ${frames.size} frames instead of $FRAMES, $dropped lost")
                else -> {
                    for ((i, part) in PARTS.withIndex()) Log.i(TAG, "BENCH ${part.first} = ${frames.sumOf { it[i + 1] } / 1e3 / frames.size}")
                    Log.i(TAG, "BENCH frame = ${frames.sumOf { it.drop(1).sum() } / 1e3 / frames.size}")
                    Log.i(TAG, "BENCH main thread = ${cpuNs / 1e3 / FRAMES}")
                    for ((i, part) in PARTS.withIndex()) Log.i(TAG, "RAN ${part.first} = ${counted[i].toDouble() / FRAMES}")
                    Log.i(TAG, "RAN frame = ${(counted[0] + counted[1] + counted[2]).toDouble() / FRAMES}")
                    Log.i(TAG, "RAN main thread = ${counted[3].toDouble() / FRAMES}")
                    if (timeSticky()) {
                        // Retain the individual work durations only after all timed work, including sticky.
                        for (chunk in frames.chunked(32)) {
                            Log.i(TAG, "WORK " + chunk.joinToString(";") { it.joinToString(",") })
                        }
                        Log.i(TAG, "BENCH done")
                    }
                }
            }
            thread.quitSafely()
        }, 500)
    }

    /** Moves each page alone, without drawing: a scrolled page places its sticky header at once. The median of [BLOCKS] blocks, taken in turns. */
    private fun timeSticky(): Boolean {
        val pages = listOf("sticky slanted" to page, "sticky ordinary" to ordinary)
        val times = List(pages.size) { LongArray(BLOCKS) }
        val ran = LongArray(pages.size)
        for (block in -1 until BLOCKS) for ((i, named) in pages.withIndex()) {
            val view = named.second
            val before = BakeBenchCounts.run { text + matrix + opacity }
            val from = System.nanoTime()
            for (call in 0 until CALLS) view.scrollTo(0, if (call % 2 == 0) stepPx else stepPx / 2)
            val took = System.nanoTime() - from
            if (block < 0) continue
            times[i][block] = took
            ran[i] += (BakeBenchCounts.run { text + matrix + opacity } - before).toLong()
        }
        for ((i, named) in pages.withIndex()) {
            Log.i(TAG, "BENCH ${named.first} = ${times[i].sorted()[BLOCKS / 2] / 1e3 / CALLS}")
            Log.i(TAG, "RAN ${named.first} = ${ran[i].toDouble() / BLOCKS / CALLS}")
        }
        // The slanted header gets a matrix in every call, an ordinary one never. Else the names above are wrong.
        val right = ran[0] == BLOCKS.toLong() * CALLS && ran[1] == 0L && pages.all { it.second.scrollY != 0 }
        if (!right) Log.i(TAG, "FAILED the sticky headers got ${ran[0]} and ${ran[1]} matrices")
        return right
    }

    private fun scrollable(view: View): List<ViewGroup> {
        if (view !is ViewGroup) return emptyList()
        val own = if (view.canScrollVertically(1)) listOf(view) else emptyList()
        return own + (0 until view.childCount).flatMap { scrollable(view.getChildAt(it)) }
    }

    companion object {
        const val PAGE = "scroll-bench"
        private const val TAG = "ScrollBench"
        private const val WARM_UP = 180
        private const val FRAMES = 300
        private const val BLOCKS = 41
        private const val CALLS = 250

        /** Rows are bound where scrollBy is called, in the animation part. */
        private val PARTS = listOf(
            "bind" to FrameMetrics.ANIMATION_DURATION,
            "measure" to FrameMetrics.LAYOUT_MEASURE_DURATION,
            "draw" to FrameMetrics.DRAW_DURATION,
        )
    }
}
