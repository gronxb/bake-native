package com.bakenative.demo

import android.graphics.Color
import android.os.Bundle
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.TextView
import androidx.fragment.app.FragmentActivity
import com.bakenative.BakeNativeRootView
import shark.AndroidReferenceMatchers
import shark.FilteringLeakingObjectFinder
import shark.HeapAnalyzer
import shark.HeapObject
import shark.OnAnalysisProgressListener
import java.io.File
import java.lang.ref.WeakReference
import kotlin.math.roundToInt

/**
 * The question of the trial for #739: a root was removed from its window without `destroy()`, and its
 * page runs a `setInterval`. Is it freed after a garbage collection, with its native document?
 *
 * Two controls: a plain view that nobody holds must be freed, and a root that a field holds must not.
 */
class Freed739Activity : FragmentActivity() {
    private companion object {
        const val TAG = "Freed739"
        const val CLOSINGS = 60
        const val ROUNDS = 3
        const val WAIT_MS = 5000L
        val TICKS = Regex("ticks=(\\d+)")
        var held: View? = null
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private lateinit var stage: FrameLayout
    private val lines = ArrayList<String>()

    /** The sides, with and without `destroy()`, that have a heap dump. */
    private val dumped = HashSet<Boolean>()

    /** The only strong reference of this activity to the view that is looked at. */
    private var current: View? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        stage = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(stage)
        later(500) { plainView() }
    }

    private fun later(ms: Long, then: () -> Unit) { main.postDelayed(then, ms) }

    private fun say(line: String) {
        lines.add(line)
        Log.i(TAG, line)
    }

    private fun newRoot(): BakeNativeRootView {
        val root = BakeNativeRootView(this)
        root.ignoresSafeArea = true
        root.bundleAssetPrefix = "page739"
        fun asset(name: String) = assets.open("page739/$name").use { it.readBytes() }
        root.loadBundle(asset("frame.baked"), asset("app.hbc"), window.decorView.width / density, 160f)
        return root
    }

    /** How many native documents wait for the end of their root. */
    private fun documents(): Int {
        val field = Class.forName("com.bakenative.BakeDocumentPeer").getDeclaredField("peers")
        field.isAccessible = true
        return (field.get(null) as Collection<*>).size
    }

    private fun ticks(view: View): Int? {
        if (view is EditText) TICKS.find(view.text)?.let { return it.groupValues[1].toInt() }
        if (view is ViewGroup) for (i in 0 until view.childCount) ticks(view.getChildAt(i))?.let { return it }
        return null
    }

    private fun show(view: View) =
        stage.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, (160 * density).roundToInt()).apply { topMargin = 200 })

    /** Collects up to ten times, until [gone] says so. */
    private fun collect(gone: () -> Boolean, left: Int = 10, then: (Int) -> Unit) {
        Runtime.getRuntime().gc()
        // The document is freed by a message to this thread, so look in a later one.
        later(150) { if (gone() || left == 1) then(11 - left) else collect(gone, left - 1, then) }
    }

    private fun plainView() {
        current = View(this).also { show(it) }
        later(300) {
            stage.removeAllViews()
            val weak = WeakReference(current)
            current = null
            collect({ weak.get() == null }) { rounds ->
                val gone = weak.get() == null
                say("${if (gone) "OK" else "FAULT"} control, a plain view that nobody holds: freed $gone, $rounds collections")
                rootWithTimer(hold = true) { rootWithTimer(hold = false) { rounds() } }
            }
        }
    }

    private fun rootWithTimer(hold: Boolean, then: () -> Unit) {
        val before = documents()
        current = newRoot().also { show(it) }
        later(2500) {
            stage.removeAllViews()
            val left = ticks(current!!)
            later(1000) {
                val off = ticks(current!!)
                val ran = (off ?: 0) - (left ?: 0)
                say("${if (ran > 0) "OK" else "RED"} off the window for 1 s, the timer ran $ran times ($left to $off)")
                val weak = WeakReference(current)
                if (hold) held = current
                current = null
                collect({ weak.get() == null && documents() == before }) { rounds ->
                    val gone = weak.get() == null
                    val kept = documents() - before
                    if (hold) {
                        say("${if (gone || kept != 1) "FAULT" else "OK"} control, a root that a field holds: freed $gone, documents left $kept")
                        (held as BakeNativeRootView).destroy()
                        held = null
                        if (documents() != before) say("FAULT destroy() left a document")
                    } else {
                        say("${if (gone && kept == 0) "OK" else "RED"} THE ANSWER, a root that nobody holds: freed $gone, documents left $kept, $rounds collections")
                    }
                    then()
                }
            }
        }
    }

    /** Three times with destroy(), three times without, in turns. */
    private fun rounds(left: Int = 2 * ROUNDS) {
        if (left == 0) return done()
        closings(destroy = left % 2 == 0) { rounds(left - 1) }
    }

    private fun closings(destroy: Boolean, then: () -> Unit) {
        val side = if (destroy) "with" else "without"
        collect({ false }, 3) {
            val documents = documents()
            val bytes = Debug.getNativeHeapAllocatedSize()
            val views = ArrayList<WeakReference<View>>()
            fun alive() = views.indices.filter { views[it].get() != null }
            fun state() = "${alive().size} views ${alive()} and ${documents() - documents} documents"
            fun allGone() = alive().isEmpty() && documents() == documents
            closeOne(destroy, views, 0) {
                val piled = documents() - documents
                collect(::allGone) { collections ->
                    val grown = (Debug.getNativeHeapAllocatedSize() - bytes) / 1024
                    say(
                        "${if (allGone()) "OK" else "RED"} $CLOSINGS closings $side destroy(): $piled documents before the collection, " +
                            "then ${state()} left, native heap $grown KB more, $collections collections",
                    )
                    if (allGone()) return@collect then()
                    // What ends by itself is gone by now.
                    later(WAIT_MS) {
                        collect(::allGone) {
                            say("${if (allGone()) "OK" else "RED"} the same $side destroy(), ${WAIT_MS / 1000} s later: ${state()} left")
                            if (allGone() || !dumped.add(destroy)) then() else holders(side, then)
                        }
                    }
                }
            }
        }
    }

    /** Dumps the heap and logs the way from a GC root to each root view that is left. */
    private fun holders(side: String, then: () -> Unit) {
        val file = File(cacheDir, "freed-$side.hprof")
        val lines = ArrayList<String>()
        Thread {
            try {
                Debug.dumpHprofData(file.path)
                val roots = object : FilteringLeakingObjectFinder.LeakingObjectFilter {
                    override fun isLeakingObject(heapObject: HeapObject) =
                        heapObject is HeapObject.HeapInstance && heapObject.instanceClassName == BakeNativeRootView::class.java.name
                }
                val result = HeapAnalyzer(OnAnalysisProgressListener.NO_OP).analyze(
                    heapDumpFile = file,
                    leakingObjectFinder = FilteringLeakingObjectFinder(listOf(roots)),
                    referenceMatchers = AndroidReferenceMatchers.appDefaults,
                )
                lines.addAll(result.toString().lines())
            } catch (e: Throwable) {
                lines.add("FAULT no holders: $e")
            }
            main.post {
                lines.forEach { Log.i(TAG, "HOLDER $side | $it") }
                then()
            }
        }.start()
    }

    private fun closeOne(destroy: Boolean, views: ArrayList<WeakReference<View>>, count: Int, then: () -> Unit) {
        if (count == CLOSINGS) return then()
        current = newRoot().also { show(it) }
        later(150) {
            stage.removeAllViews()
            if (destroy) (current as BakeNativeRootView).destroy()
            views.add(WeakReference(current))
            current = null
            closeOne(destroy, views, count + 1, then)
        }
    }

    private fun done() {
        stage.addView(TextView(this).apply {
            text = lines.joinToString("\n\n")
            textSize = 13f
            setTextColor(Color.BLACK)
            setPadding(24, 200, 24, 0)
        })
        stage.post { Log.i(TAG, "DONE") }
    }
}
