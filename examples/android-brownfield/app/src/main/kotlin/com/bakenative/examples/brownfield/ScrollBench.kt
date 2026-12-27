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
    private data class Loss(val previous: Long, val current: Long, val count: Int)
    private val losses = mutableListOf<Loss>()
    private var frame = 0
    private var stepPx = 0
    private var fromPx = 0
    private var fromVsync = 0L
    private var fromCpu = 0L

    private val token = requireNotNull(activity.intent.getStringExtra(ATTEMPT))
    private val countersOnly = token.startsWith("probe-")
    private fun note(line: String) { Log.i(TAG, "$token ${activity.packageName} $line") }

    private class Hits {
        var text = 0
        var matrix = 0
        var opacity = 0
        val total get() = text + matrix + opacity
        fun mark() {
            text = BakeBenchCounts.text
            matrix = BakeBenchCounts.matrix
            opacity = BakeBenchCounts.opacity
        }
        fun addSince(previous: Hits) {
            text += BakeBenchCounts.text - previous.text
            matrix += BakeBenchCounts.matrix - previous.matrix
            opacity += BakeBenchCounts.opacity - previous.opacity
        }
        fun clear() {
            text = 0
            matrix = 0
            opacity = 0
        }
        override fun toString() = "text=$text matrix=$matrix opacity=$opacity"
    }

    // Preallocate the phase counters. No snapshots or log messages during the measured callbacks.
    private val runs = Array(3) { Hits() }
    private val seen = Hits()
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
        check(token.matches(Regex("(probe-)?[0-9a-f]{32}")))
        note("BEGIN")
        activity.window.decorView.postDelayed({
            val scrolling = scrollable(activity.window.decorView)
            val inner = scrolling.lastOrNull { it is ScrollingView }
            // The document can scroll by its own margin. It holds the two pages, and is not one of them.
            val outer = scrolling.filter { it !is ScrollingView && scrollable(it).none { inside -> inside !== it && inside !is ScrollingView } }
            if (inner == null || outer.size != 2) return@postDelayed note("FAILED not a list and two pages: $scrolling").let {}
            list = inner
            page = outer[0]
            ordinary = outer[1]
            activity.window.decorView.viewTreeObserver.addOnPreDrawListener(this)
            stepPx = (32 * activity.resources.displayMetrics.density).roundToInt()
            if (!countersOnly) activity.window.addOnFrameMetricsAvailableListener(this, Handler(thread.looper))
            Choreographer.getInstance().postFrameCallback(this)
        }, 2000)
    }

    /** Gives the runs since the last call to [part], or only to the whole. */
    private fun count(part: Int) {
        if (part < 3) runs[part].addSince(seen)
        seen.mark()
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
            for (part in runs) part.clear()
            startText = BakeBenchCounts.text
            startMatrix = BakeBenchCounts.matrix
            startOpacity = BakeBenchCounts.opacity
            if (!countersOnly) fromCpu = Debug.threadCpuTimeNanos()
        }
        if (frame == WARM_UP + FRAMES) {
            val cpu = if (countersOnly) 0L else Debug.threadCpuTimeNanos() - fromCpu
            return finish(vsync, cpu, offset() - fromPx)
        }
        list.scrollBy(0, stepPx)
        // The frame callback runs inside FrameMetrics.ANIMATION_DURATION. Burn CPU, never sleep.
        if (planted && !countersOnly && frame >= WARM_UP) {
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
            if (dropped > 0) losses += Loss(metrics.lastOrNull()?.get(0) ?: -1, row[0], dropped)
            metrics += row
        }
    }

    private fun offset() = (list as ScrollingView).computeVerticalScrollOffset()

    private fun finish(toVsync: Long, cpuNs: Long, movedPx: Int) {
        activity.window.decorView.viewTreeObserver.removeOnPreDrawListener(this)
        val counted = IntArray(3) { runs[it].total }
        for ((i, part) in PARTS.withIndex()) note("HITS ${part.first} ${runs[i]}")
        val text = BakeBenchCounts.text - startText
        val matrix = BakeBenchCounts.matrix - startMatrix
        val opacity = BakeBenchCounts.opacity - startOpacity
        note("CALLS text=$text matrix=$matrix opacity=$opacity")
        if (countersOnly) {
            if (abs(movedPx - FRAMES * stepPx) > 2 * stepPx) note("FAILED counter probe travel")
            else if (timeSticky()) note("CHECK done")
            thread.quitSafely()
            return
        }
        note("PLANT frames=$plantedFrames cpuNs=$plantedCpu")
        // The last frames are reported after they were drawn.
        list.postDelayed({
            activity.window.removeOnFrameMetricsAvailableListener(this)
            val (frames, gaps) = synchronized(metrics) {
                metrics.filter { it[0] in fromVsync until toVsync } to losses.toList()
            }
            // Only a gap strictly bracketed outside the sample can be excluded from measured loss.
            val outside = gaps.filter {
                it.previous < it.current && (it.current <= fromVsync || it.previous >= toVsync)
            }.sumOf { it.count }
            val dropped = gaps.sumOf { it.count } - outside
            note("WINDOW from=$fromVsync until=$toVsync")
            for (gap in gaps) note("GAP previous=${gap.previous} current=${gap.current} count=${gap.count}")
            note("SAMPLE frames=${frames.size} dropped=$dropped outside=$outside distance=$movedPx step=$stepPx cpuNs=$cpuNs")
            when {
                abs(movedPx - FRAMES * stepPx) > 2 * stepPx -> note("FAILED the list moved $movedPx px instead of ${FRAMES * stepPx}")
                frames.zipWithNext().any { (a, b) -> a[0] >= b[0] } -> note("FAILED duplicate or unordered frames")
                frames.size > FRAMES -> note("FAILED excess frames")
                dropped > 0 || frames.size < FRAMES -> {
                    for (chunk in frames.chunked(32)) note("STAMPS " + chunk.joinToString(",") { it[0].toString() })
                    note("FAILED ${frames.size} frames instead of $FRAMES, $dropped lost")
                }
                else -> {
                    for ((i, part) in PARTS.withIndex()) note("BENCH ${part.first} = ${frames.sumOf { it[i + 1] } / 1e3 / frames.size}")
                    note("BENCH frame = ${frames.sumOf { it.drop(1).sum() } / 1e3 / frames.size}")
                    note("BENCH main thread = ${cpuNs / 1e3 / FRAMES}")
                    for ((i, part) in PARTS.withIndex()) note("RAN ${part.first} = ${counted[i].toDouble() / FRAMES}")
                    note("RAN frame = ${(counted[0] + counted[1] + counted[2]).toDouble() / FRAMES}")
                    note("RAN main thread = ${(text + matrix + opacity).toDouble() / FRAMES}")
                    if (timeSticky()) {
                        // Retain the individual work durations only after all timed work, including sticky.
                        for (chunk in frames.chunked(32)) {
                            note("WORK " + chunk.joinToString(";") { it.joinToString(",") })
                        }
                        note("BENCH done")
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
        val ran = Array(pages.size) { Hits() }
        val before = Hits()
        for (block in -1 until BLOCKS) for ((i, named) in pages.withIndex()) {
            val view = named.second
            before.mark()
            val from = if (countersOnly) 0L else System.nanoTime()
            for (call in 0 until CALLS) view.scrollTo(0, if (call % 2 == 0) stepPx else stepPx / 2)
            val took = if (countersOnly) 0L else System.nanoTime() - from
            if (block < 0) continue
            times[i][block] = took
            ran[i].addSince(before)
        }
        for ((i, named) in pages.withIndex()) {
            note("HITS ${named.first} ${ran[i]}")
            if (!countersOnly) {
                note("BENCH ${named.first} = ${times[i].sorted()[BLOCKS / 2] / 1e3 / CALLS}")
                note("RAN ${named.first} = ${ran[i].total.toDouble() / BLOCKS / CALLS}")
            }
        }
        // Repeat the alternating positions outside the timed loops and check each call.
        // Two updates on one position must not stand in for a missing update on the next.
        for ((i, named) in pages.withIndex()) {
            val view = named.second
            val want = if (i == 0) 1 else 0
            val check = Hits()
            val positions = IntArray(CALLS)
            for (call in 0 until CALLS) {
                val requested = if (call % 2 == 0) stepPx else stepPx / 2
                before.mark()
                view.scrollTo(0, requested)
                check.clear()
                check.addSince(before)
                positions[call] = view.scrollY
                if (check.matrix != want || check.total != want || positions[call] != requested) {
                    note("FAILED ${named.first} call=$call $check requested=$requested y=${positions[call]}")
                    return false
                }
            }
            if (ran[i].matrix != want * BLOCKS * CALLS || ran[i].total != ran[i].matrix) {
                note("FAILED ${named.first} ${ran[i]}")
                return false
            }
            note("POSITIONS ${named.first} step=$stepPx y=${positions.joinToString(",")}")
        }
        return true
    }

    private fun scrollable(view: View): List<ViewGroup> {
        if (view !is ViewGroup) return emptyList()
        val own = if (view.canScrollVertically(1)) listOf(view) else emptyList()
        return own + (0 until view.childCount).flatMap { scrollable(view.getChildAt(it)) }
    }

    companion object {
        const val ATTEMPT = "ScrollBenchAttempt"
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
