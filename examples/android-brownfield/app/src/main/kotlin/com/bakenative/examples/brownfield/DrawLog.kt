package com.bakenative.examples.brownfield

import android.app.Activity
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.inspector.WindowInspector

/**
 * Test switch: `adb shell settings put global bakenative_draw_log 1`. Logs where the page and every other window of the
 * app are, each time a frame is about to be drawn with other numbers. tools/android-ime-probe/modal-first.sh reads it.
 */
internal class DrawLog private constructor(private val activity: Activity) : Choreographer.FrameCallback {
    private val seen = HashSet<View>()
    private val start = SystemClock.uptimeMillis()

    /** Runs before the layout and drawing of the same frame, so a new window is found before its first one. */
    override fun doFrame(frameTimeNanos: Long) {
        if (activity.isDestroyed) return
        for (window in windows()) {
            if (seen.add(window)) follow(window)
        }
        Choreographer.getInstance().postFrameCallback(this)
    }

    private fun follow(window: View) {
        val name = if (window === activity.window.decorView) "page" else "window-${seen.size}"
        var draws = 0
        var last = ""
        window.viewTreeObserver.addOnPreDrawListener(ViewTreeObserver.OnPreDrawListener {
            draws++
            val now = chain(window)
            if (now != last) Log.i(TAG, "$name draw=$draws ms=${SystemClock.uptimeMillis() - start} $now")
            last = now
            true
        })
    }

    /** The window, then the last child of the last child and so on: position on the screen and size in px. */
    private fun chain(window: View): String {
        val content = window.findViewById<View>(android.R.id.content) ?: window
        val parts = ArrayList<String>()
        parts += place(window)
        var at: View? = content
        while (at != null && parts.size < DEPTH) {
            parts += place(at)
            val group = at as? ViewGroup
            // The page's root and the dialog's container have their content last, everything below it first.
            at = group?.getChildAt(if (parts.size < 4) group.childCount - 1 else 0)
        }
        return parts.joinToString(" > ")
    }

    private fun place(view: View): String {
        val at = IntArray(2)
        view.getLocationOnScreen(at)
        return "${at[0]},${at[1]} ${view.width}x${view.height}"
    }

    @Suppress("UNCHECKED_CAST")
    private fun windows(): List<View> {
        if (Build.VERSION.SDK_INT >= 29) return WindowInspector.getGlobalWindowViews()
        // Test code only: Android 9 has no public list.
        val global = Class.forName("android.view.WindowManagerGlobal")
        val views = global.getDeclaredField("mViews").apply { isAccessible = true }
        return ArrayList(views.get(global.getMethod("getInstance").invoke(null)) as List<View>)
    }

    companion object {
        private const val TAG = "DrawLog"
        private const val DEPTH = 8

        fun startIfAsked(activity: Activity) {
            if (Settings.Global.getInt(activity.contentResolver, "bakenative_draw_log", 0) == 1) {
                Choreographer.getInstance().postFrameCallback(DrawLog(activity))
            }
        }
    }
}
