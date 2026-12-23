package com.bakenative.demo

import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import com.bakenative.Probe739

/**
 * What one commit and one event cost, to compare the weak hold of #739 with the strong one.
 * cost.sh copies it into the demo app, next to `Probe739` in the library.
 */
class Cost739Activity : FragmentActivity() {
    private lateinit var root: BakeNativeRootView
    private val lines = ArrayList<String>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        val stage = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(stage)
        stage.post {
            root = BakeNativeRootView(this)
            root.ignoresSafeArea = true
            root.bundleAssetPrefix = "cost739"
            fun asset(name: String) = assets.open("cost739/$name").use { it.readBytes() }
            val density = resources.displayMetrics.density
            stage.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            root.loadBundle(asset("frame.baked"), asset("app.hbc"), stage.width / density, stage.height / density)
            Handler(Looper.getMainLooper()).postDelayed({ measure(stage) }, 3000)
        }
    }

    /** The median of eleven rounds of 100 ms, in ns for one call. */
    private inline fun measure(name: String, work: (Int) -> Unit) {
        var n = 0
        val warm = System.nanoTime() + 700_000_000
        while (System.nanoTime() < warm) work(n++)
        val rounds = List(11) {
            val start = System.nanoTime()
            var calls = 0
            while (System.nanoTime() - start < 100_000_000) {
                repeat(20) { work(n++) }
                calls += 20
            }
            (System.nanoTime() - start) / calls
        }.sorted()
        lines.add("RESULT $name ${rounds[5]} ns (${rounds[0]} to ${rounds[10]})")
    }

    private fun moved(view: View): Float {
        var most = view.translationX
        if (view is ViewGroup) for (i in 0 until view.childCount) most = maxOf(most, moved(view.getChildAt(i)))
        return most
    }

    private fun measure(stage: FrameLayout) {
        Probe739.event(root, "move", 7.0)
        Probe739.commit(root)
        if (moved(root) <= 0f) lines.add("FAULT the event moved no view")
        measure("commit-without-change") { Probe739.commit(root) }
        measure("event-without-listener") { Probe739.event(root, "nothing", 0.0) }
        measure("event-that-moves-20-views") { Probe739.event(root, "move", (it % 50).toDouble()) }
        lines.forEach { Log.i("Cost739", it) }
        Log.i("Cost739", "DONE")
        stage.addView(TextView(this).apply {
            text = lines.joinToString("\n")
            setTextColor(Color.BLACK)
            setBackgroundColor(Color.WHITE)
            setPadding(24, 300, 24, 0)
        })
    }
}
