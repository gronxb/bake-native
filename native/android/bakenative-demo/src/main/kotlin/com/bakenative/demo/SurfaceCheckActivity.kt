package com.bakenative.demo

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.os.Debug
import android.util.Log
import android.view.Choreographer
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import com.bakenative.BakeNativeCustomViewRegistry
import com.bakenative.NativeView
import com.bakenative.ViewDefinition

/**
 * Device check for #757, not for `main`. A SurfaceView inside a native view changes its height five
 * times. Its surface must have the new size in the frame of the request or the next one. Then it
 * measures what 50 native views at rest cost in a frame.
 *
 *     adb shell am start -W -n com.bakenative.demo/.SurfaceCheckActivity
 *     adb logcat -d -s SurfaceCheck
 */
class SurfaceCheckActivity : Activity() {
    /** Places its child as the engine does, without a measure. */
    private class Page(context: Context) : ViewGroup(context) {
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) =
            getChildAt(0).layout(40, 200, 640, 1000)
    }

    private lateinit var surface: SurfaceView
    private var frame = 0
    private var changedInFrame = -1
    private var changedTo = 0
    private var failures = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        BakeNativeCustomViewRegistry.register(object : NativeView<FrameLayout> {
            override fun definition() = ViewDefinition<FrameLayout> {
                Name(NAME)
                View { context -> widget(context) }
            }
        })
        val box: View = BakeNativeCustomViewRegistry.create(BakeNativeCustomViewRegistry.typeIdFor(NAME), this)!!
        setContentView(Page(this).apply { addView(box) })
        Choreographer.getInstance().postFrameCallback(::onFrame)
    }

    private fun widget(context: Context) = FrameLayout(context).apply {
        setBackgroundColor(Color.LTGRAY)
        surface = SurfaceView(context)
        surface.holder.addCallback(object : SurfaceHolder.Callback {
            override fun surfaceCreated(holder: SurfaceHolder) = Unit
            override fun surfaceDestroyed(holder: SurfaceHolder) = Unit
            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
                changedInFrame = frame
                changedTo = height
                holder.lockCanvas()?.let {
                    it.drawColor(Color.BLUE)
                    holder.unlockCanvasAndPost(it)
                }
            }
        })
        addView(surface, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, 200))
    }

    /** The first 60 frames are for the start. Then one request in every 30 frames, judged 20 frames later. */
    private fun onFrame(@Suppress("UNUSED_PARAMETER") time: Long) {
        frame++
        val step = (frame - 60) / 30
        val height = 200 + 100 * (step + 1)
        if (frame >= 60 && step < 5) {
            if ((frame - 60) % 30 == 0) {
                surface.layoutParams = surface.layoutParams.apply { this.height = height }
            }
            if ((frame - 60) % 30 == 20) report(step, height)
        }
        if (step < 5) {
            Choreographer.getInstance().postFrameCallback(::onFrame)
        } else {
            Log.i(TAG, if (failures == 0) "PASS" else "FAIL $failures of 5")
            measureIdleViews()
        }
    }

    private fun measureIdleViews() {
        val page = findViewById<ViewGroup>(android.R.id.content)
        val observer = page.viewTreeObserver
        val without = idleCost(observer)
        val type = BakeNativeCustomViewRegistry.typeIdFor(IDLE)
        BakeNativeCustomViewRegistry.register(object : NativeView<View> {
            override fun definition() = ViewDefinition<View> {
                Name(IDLE)
                View { context -> View(context) }
            }
        })
        val boxes = List(50) { BakeNativeCustomViewRegistry.create(type, this)!! }
        boxes.forEach { page.addView(it, FrameLayout.LayoutParams(20, 20)) }
        boxes.forEach { (it as ViewGroup).getChildAt(0).requestLayout() }
        page.postDelayed({
            Log.i(TAG, "idle frame, ns and bytes: without $without, with 50 views ${idleCost(observer)}")
            Log.i(TAG, "DONE")
        }, 500)
    }

    /** The smallest of ten rounds: ns and bytes of one frame's pre-draw calls. */
    private fun idleCost(observer: ViewTreeObserver): Pair<Long, Long> {
        var time = Long.MAX_VALUE
        var bytes = Long.MAX_VALUE
        repeat(10) {
            val startBytes = Debug.getRuntimeStat("art.gc.bytes-allocated").toLong()
            val start = System.nanoTime()
            for (i in 0 until 2000) observer.dispatchOnPreDraw()
            time = minOf(time, (System.nanoTime() - start) / 2000)
            bytes = minOf(bytes, (Debug.getRuntimeStat("art.gc.bytes-allocated").toLong() - startBytes) / 2000)
        }
        return time to bytes
    }

    private fun report(step: Int, height: Int) {
        val late = changedInFrame - (60 + step * 30)
        val good = changedTo == height && surface.height == height && late in 0..1
        if (!good) failures++
        Log.i(TAG, "wanted $height, view ${surface.height}, surface $changedTo, frames later $late: ${if (good) "ok" else "WRONG"}")
    }

    private companion object {
        const val NAME = "SurfaceCheck"
        const val IDLE = "IdleCheck"
        const val TAG = "SurfaceCheck"
    }
}
