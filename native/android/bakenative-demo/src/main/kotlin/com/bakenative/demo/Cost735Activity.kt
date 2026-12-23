package com.bakenative.demo

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import com.bakenative.Probe735

/** What the draw listener of a resting root costs in one frame: 10 roots with at least 20 parents each. */
class Cost735Activity : FragmentActivity() {
    private val roots = ArrayList<BakeNativeRootView>()
    private var kept: Any? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        // Otherwise the window keeps the bars for itself before Android 15, and a root without bars never looks.
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        val stage = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(stage)
        val row = LinearLayout(this)
        repeat(ROOTS) {
            val root = BakeNativeRootView(this).also { roots.add(it) }
            row.addView(root, LinearLayout.LayoutParams(0, 200, 1f))
        }
        var inner: View = row
        repeat(PARENTS) { inner = FrameLayout(this).apply { addView(inner, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) } }
        stage.addView(inner, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        Handler(Looper.getMainLooper()).postDelayed({ measure(stage) }, 1500)
    }

    private fun parents(view: View): Int {
        var count = 0
        var parent = view.parent
        while (parent is View) {
            count++
            parent = parent.parent
        }
        return count
    }

    /** The median of nine rounds, in ns for one call of [work]. */
    private inline fun nanos(work: () -> Unit): Long {
        repeat(WARM_UP) { work() }
        return List(9) {
            val start = System.nanoTime()
            repeat(CALLS) { work() }
            (System.nanoTime() - start) / CALLS
        }.sorted()[4]
    }

    private fun allocated() = Debug.getRuntimeStat("art.gc.bytes-allocated").toLong()

    private inline fun bytes(work: () -> Unit): Long {
        // The least of five, because other threads of the app allocate too.
        return List(5) {
            val start = allocated()
            repeat(CALLS) { work() }
            allocated() - start
        }.min()
    }

    private fun measure(stage: ViewGroup) {
        val one = roots.first()
        val lines = ArrayList<String>()
        roots.forEachIndexed { i, root ->
            Probe735.whyNoLook(root)?.let { lines.add("FAULT: root $i does not look at its place, so nothing is measured: $it") }
        }
        val oneNs = nanos { Probe735.beforeDraw(one) }
        val allNs = nanos { for (i in roots.indices) Probe735.beforeDraw(roots[i]) }
        val listenerBytes = bytes { for (i in roots.indices) Probe735.beforeDraw(roots[i]) }
        val controlBytes = bytes { kept = IntArray(2) }
        if (controlBytes < CALLS) lines.add("FAULT: the counter does not see allocations ($controlBytes bytes)")
        lines.add("one root, ${parents(one)} parents: $oneNs ns a frame")
        lines.add("$ROOTS roots in one window: $allNs ns a frame")
        lines.add("$listenerBytes bytes in $CALLS frames of $ROOTS roots; control, one IntArray(2) a frame: $controlBytes bytes")
        lines.add("DONE")
        lines.forEach { Log.i("Cost735", it) }
        stage.addView(TextView(this).apply {
            text = lines.joinToString("\n")
            textSize = 14f
            setTextColor(Color.BLACK)
            setPadding(24, 400, 24, 0)
        })
    }

    private companion object {
        const val ROOTS = 10
        const val PARENTS = 20
        const val WARM_UP = 50_000
        const val CALLS = 20_000
    }
}
