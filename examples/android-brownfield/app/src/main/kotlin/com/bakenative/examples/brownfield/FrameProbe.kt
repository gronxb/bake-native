package com.bakenative.examples.brownfield

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.PixelCopy
import android.view.View
import java.util.Locale
import kotlin.math.abs

/**
 * What the screen showed, frame by frame, right after a Brownfield screen opened (test runs only:
 * `--ez probeFrames true`): each committed frame of the window, for the first [FRAMES] frames, is
 * copied (PixelCopy, at 1/10 size) and its content area (below the action bar) checked for being
 * blank: one color over almost all of it (a white or background-only frame, whatever the view tree
 * says). One line per open (tag `BrownfieldFrames`):
 *
 *   frames video: 12 copied, blank 0, first non-blank #1 +88 ms, blank at: -
 */
class FrameProbe(private val activity: Activity, private val name: String, private val tapNs: Long) {
    private data class Shot(val index: Int, val ms: Double, val blank: Boolean)

    private val shots = mutableListOf<Shot>()
    private var commits = 0
    private var done = false
    private val worker = HandlerThread("BrownfieldFrameProbe").apply { start() }
    private val handler = Handler(worker.looper)
    private val main = Handler(activity.mainLooper)

    fun start() {
        val decor = activity.window.decorView
        val callback = object : Runnable {
            override fun run() {
                if (done) return
                afterFrame(decor) {
                    val index = ++commits
                    val ms = (SystemClock.elapsedRealtimeNanos() - tapNs) / 1e6
                    copy(index, ms)
                    if (index < FRAMES) main.post(this) else main.postDelayed({ report() }, 600)
                }
                decor.invalidate()
            }
        }
        main.post(callback)
        main.postDelayed({ report() }, 4000)
    }

    /** Android 9 does not say when a frame is committed. There it is the first message after the frame was drawn. */
    private fun afterFrame(decor: View, then: () -> Unit) {
        if (Build.VERSION.SDK_INT >= 29) decor.viewTreeObserver.registerFrameCommitCallback(then)
        else Choreographer.getInstance().postFrameCallback { main.post(then) }
    }

    private fun copy(index: Int, ms: Double) {
        val decor = activity.window.decorView
        if (decor.width <= 0 || decor.height <= 0) return
        val bmp = Bitmap.createBitmap(decor.width / 10, decor.height / 10, Bitmap.Config.ARGB_8888)
        try {
            PixelCopy.request(activity.window, bmp, { result ->
                if (result == PixelCopy.SUCCESS) synchronized(shots) { shots += Shot(index, ms, blank(bmp)) }
                bmp.recycle()
            }, handler)
        } catch (e: IllegalArgumentException) {
            bmp.recycle()
        }
    }

    /** Nothing drawn in the content area (below the top 13 %: status bar and action bar; above the
     *  bottom 6 %: navigation bar): under 0.3 % of its pixels differ from its centre's color by
     *  more than 48 in a channel. Text, images or controls anywhere make the frame not blank; a
     *  dark page of dark panels with text (stress-views before its tiles fly in) is not blank. */
    private fun blank(b: Bitmap): Boolean {
        val top = (b.height * 0.13).toInt()
        val bottom = (b.height * 0.94).toInt()
        val ref = b.getPixel(b.width / 2, (top + bottom) / 2)
        var differ = 0
        var all = 0
        for (y in top until bottom) for (x in 0 until b.width) {
            val p = b.getPixel(x, y)
            all++
            if (abs(Color.red(p) - Color.red(ref)) > 48 || abs(Color.green(p) - Color.green(ref)) > 48 || abs(Color.blue(p) - Color.blue(ref)) > 48) differ++
        }
        return all > 0 && differ < all * 0.003
    }

    private fun report() {
        if (done) return
        done = true
        handler.postDelayed({
            val list = synchronized(shots) { shots.sortedBy { it.index } }
            val firstContent = list.firstOrNull { !it.blank }
            val blankAt = list.filter { it.blank }.joinToString(",") { String.format(Locale.ROOT, "#%d+%.0f", it.index, it.ms) }.ifEmpty { "-" }
            Log.i(TAG, String.format(Locale.ROOT, "frames %s: %d copied, blank %d, first non-blank %s, blank at: %s",
                name, list.size, list.count { it.blank },
                firstContent?.let { String.format(Locale.ROOT, "#%d +%.0f ms", it.index, it.ms) } ?: "none", blankAt))
            worker.quitSafely()
        }, 300)
    }

    companion object {
        const val TAG = "BrownfieldFrames"
        const val EXTRA = "probeFrames"
        const val FRAMES = 12
    }
}
