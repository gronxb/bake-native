package com.bakenative

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import kotlin.math.roundToInt

// NEVER MERGE. One activity launch is one side of one pair. Both clocks use
// the same commit. Yield between chunks without scheduling inside a sample.
class Commit498Activity : Activity() {
    private lateinit var root: BakeNativeRootView
    private val samples = LongArray(3000)
    private val throughLayout = LongArray(3000)
    private val result = StringBuilder()
    private var index = -300
    private var row = 1
    private var widthSpec = 0
    private var heightSpec = 0
    private var shortHeight = 0
    private var checksum = 0L
    private var mask = 15

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        check(Build.SUPPORTED_ABIS.first() == "arm64-v8a")
        mask = requireNotNull(intent.getStringExtra("rows")).toInt()
        check(mask in 1..15)
        root = BakeNativeRootView(this).apply { isAppRoot = true }
        val w = (384 * root.density).roundToInt()
        val h = (640 * root.density).roundToInt()
        widthSpec = View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY)
        heightSpec = View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY)
        setContentView(FrameLayout(this).apply { addView(root, FrameLayout.LayoutParams(w, h)) })
        root.postDelayed({ runCatching { startRow() }.onFailure(::fail) }, 500)
    }

    private fun fail(error: Throwable) {
        android.util.Log.e("Commit498", "Benchmark failed", error)
        show("FAILED498 " + error.toString())
    }

    private fun show(message: String) {
        android.util.Log.i("Commit498", message)
        setContentView(TextView(this).apply {
            text = message
            textSize = 15f
            setPadding(32, 120, 32, 32)
        })
    }

    private fun resetDoc() {
        root.jniReset(root.nativeHandle)
        root.syncEnvironmentFromContext()
        root.jniSetExternalChrome(root.nativeHandle, true, true)
    }

    private fun startRow() {
        while (row <= 4 && (mask and (1 shl (row - 1))) == 0) row++
        if (row > 4) {
            show("BENCH498 " + intent.getStringExtra("run") + " " + result + "sum=" + checksum + " END")
            return
        }
        check(root.width > 0 && root.height > 0 && root.nativeHandle != 0L)
        index = -300
        if (row != 4) {
            resetDoc()
            check(root.jniCommit(root.nativeHandle, -10f * row, 640f, root.density)!![0] > 0)
            shortHeight = root.pageScrollView.getChildAt(0).height
        }
        chunk()
    }

    private fun chunk() {
        val stop = SystemClock.uptimeMillis() + 80
        do {
            if (row == 4) resetDoc()
            val flip = (index and 1) == 0
            val code = -(row * 10 + if (flip) 1 else 0).toFloat()
            val handle = root.nativeHandle
            val scale = root.density
            val t0 = System.nanoTime()
            val stats = root.jniCommit(handle, code, 640f, scale)!!
            val t1 = System.nanoTime()
            root.forceLayout()
            root.measure(widthSpec, heightSpec)
            root.layout(0, 0, root.measuredWidth, root.measuredHeight)
            val t2 = System.nanoTime()
            if (index >= 0) {
                samples[index] = t1 - t0
                throughLayout[index] = t2 - t0
            }
            check(if (row == 2) stats[0] == 0L else stats[0] > 0L) {
                "row=$row sample=$index layoutRuns=" + stats[0]
            }
            val page = root.pageScrollView
            when (row) {
                1 -> {
                    check(page.childCount == 512)
                    val expected = if (flip) 96 else 80
                    check(page.getChildAt(256).width == (expected * scale).roundToInt())
                }
                2, 3 -> {
                    val label = page.getChildAt(0) as BakeText
                    val expected = if (!flip) "Alpha" else if (row == 2) "Beta" else "Alpha\nBeta\nGamma"
                    check(label.textValue == expected)
                    check(if (row == 3 && flip) label.height > shortHeight else label.height == shortHeight)
                }
                4 -> check(page.childCount == 40 && page.getChildAt(39).width == (80 * scale).roundToInt())
            }
            checksum += stats[0] + stats[1] + stats[2] + page.childCount
            index++
        } while (index < samples.size && SystemClock.uptimeMillis() < stop)
        if (index == samples.size) {
            samples.sort()
            throughLayout.sort()
            result.append(row).append('=').append(samples[1500]).append('/').append(throughLayout[1500]).append(' ')
            row++
            root.post { runCatching { startRow() }.onFailure(::fail) }
        } else {
            root.post { runCatching { chunk() }.onFailure(::fail) }
        }
    }
}
