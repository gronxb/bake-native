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
        val TICKS = Regex("ticks=(\\d+)")
        var held: View? = null
    }

    private val main = Handler(Looper.getMainLooper())
    private val density get() = resources.displayMetrics.density
    private lateinit var stage: FrameLayout
    private val lines = ArrayList<String>()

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
                rootWithTimer(hold = true) { rootWithTimer(hold = false) { closings(destroy = true) } }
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

    private fun closings(destroy: Boolean) {
        collect({ false }, 3) {
            val documents = documents()
            val bytes = Debug.getNativeHeapAllocatedSize()
            val views = ArrayList<WeakReference<View>>()
            closeOne(destroy, views, 0) {
                val piled = documents() - documents
                collect({ views.all { it.get() == null } && documents() == documents }) { rounds ->
                    val alive = views.count { it.get() != null }
                    val kept = documents() - documents
                    val grown = (Debug.getNativeHeapAllocatedSize() - bytes) / 1024
                    say(
                        "${if (alive == 0 && kept == 0) "OK" else "RED"} $CLOSINGS closings ${if (destroy) "with" else "without"} destroy(): " +
                            "$piled documents before the collection, then $alive views and $kept documents left, " +
                            "native heap $grown KB more, $rounds collections",
                    )
                    if (destroy) closings(destroy = false) else done()
                }
            }
        }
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
