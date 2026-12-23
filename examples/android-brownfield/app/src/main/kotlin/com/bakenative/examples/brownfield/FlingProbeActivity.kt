package com.bakenative.examples.brownfield

import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import android.widget.ScrollView
import androidx.activity.ComponentActivity
import androidx.recyclerview.widget.RecyclerView
import com.bakenative.BakeNativeRootView
import kotlin.math.roundToInt

/**
 * Probe for #711, not for a release. `--es case page|nested|list|host|octane` opens one page of tests/fling-probe
 * and logs, with the tag FlingProbe, the scroll position of every frame that moved and every touch.
 */
class FlingProbeActivity : ComponentActivity() {
    private lateinit var top: ViewGroup
    private var root: BakeNativeRootView? = null

    // The scroll position of the last frames, newest last, and when it last changed.
    private val frames = ArrayDeque<Int>()
    private var movedAt = 0L
    private var moving = false
    private var resting = 0

    private val frame = object : Choreographer.FrameCallback {
        override fun doFrame(nanos: Long) {
            val at = position(top)
            if (frames.isNotEmpty() && frames.last() != at) {
                movedAt = SystemClock.uptimeMillis()
                moving = true
                Log.i(TAG, "FRAME t=$movedAt y=$at")
            }
            // Four frames without a move after one with a move: at rest.
            if (moving && frames.isNotEmpty() && frames.last() == at) {
                if (++resting == 4) {
                    moving = false
                    Log.i(TAG, "REST y=$at")
                }
            } else {
                resting = 0
            }
            frames.addLast(at)
            if (frames.size > 3) frames.removeFirst()
            Choreographer.getInstance().postFrameCallback(this)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val case = intent.getStringExtra("case") ?: "page"
        val prefix = "octane/fling-" + if (case == "host") "page" else case
        val density = resources.displayMetrics.density
        val bn = BakeNativeRootView(this).apply {
            bundleAssetPrefix = prefix
            fitsContent = false
        }
        root = bn
        top = if (case == "host") {
            // The root is as tall as its content, so only the app's own ScrollView scrolls.
            val column = FrameLayout(this)
            column.addView(
                bn,
                FrameLayout.LayoutParams((280 * density).roundToInt(), (CONTENT_DP * density).roundToInt()).apply {
                    leftMargin = (32 * density).roundToInt()
                    topMargin = (60 * density).roundToInt()
                },
            )
            ScrollView(this).apply { addView(column) }
        } else {
            FrameLayout(this).apply { addView(bn, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }
        }
        setContentView(top)
        bn.post {
            fun asset(name: String) = runCatching { assets.open("$prefix/$name").readBytes() }.getOrNull()
            val code = asset("app.hbc")
            if (code == null) {
                Log.e(TAG, "NO BUNDLE $prefix")
                return@post
            }
            bn.loadBundle(asset("frame.baked") ?: asset("app.baked"), code, bn.width / density, bn.height / density)
            Log.i(TAG, "LOADED case=$case")
        }
        Choreographer.getInstance().postFrameCallback(frame)
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                val now = SystemClock.uptimeMillis()
                Log.i(TAG, "DOWN t=$now y=${position(top)} frames=${frames.joinToString(",")} still=${now - movedAt}")
            }
            MotionEvent.ACTION_UP -> Log.i(TAG, "UP t=${SystemClock.uptimeMillis()} y=${position(top)}")
        }
        return super.dispatchTouchEvent(ev)
    }

    /** How far everything here has scrolled, in px. */
    private fun position(view: View): Int {
        if (view is RecyclerView) return view.computeVerticalScrollOffset()
        var sum = view.scrollY
        if (view is ViewGroup) for (i in 0 until view.childCount) sum += position(view.getChildAt(i))
        return sum
    }

    override fun onDestroy() {
        Choreographer.getInstance().removeFrameCallback(frame)
        root?.destroy()
        root = null
        super.onDestroy()
    }

    private companion object {
        const val TAG = "FlingProbe"
        const val CONTENT_DP = 8000
    }
}
