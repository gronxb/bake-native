package com.bakenative

import android.os.Build
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewTreeObserver

/**
 * Throw-away measurement of the bytes per commit with a default font, never for `main`. The page names a part in the placeholder of its marker field
 * ("meter:<part>:<run>"). One second later the part starts, and one line in logcat gives what the main thread did.
 */
@Suppress("DEPRECATION")
internal object FieldMeter {
    private const val TAG = "FieldMeter"
    private const val LETTERS = 200
    private const val LOOP_FRAMES = 300
    private const val LOOP_MS = 16L
    private val main = Handler(Looper.getMainLooper())

    // Plain numbers, so counting allocates nothing. Everything runs on the main thread.
    private var on = false
    private var letters = 0
    private var commits = 0
    private var draws = 0
    private var measures = 0
    private var layouts = 0
    private var bytesAtStart = 0
    private var startedAt = 0L
    private var name = ""
    private var view: View? = null
    private var loopLeft = 0
    private var loopAllocates = false
    @Volatile private var sink: ByteArray? = null

    private val drawn = ViewTreeObserver.OnDrawListener { if (on) draws++ }
    private val stopRun = Runnable { stop() }

    // A handler, not a Choreographer: on API 34 Android itself allocates 296 bytes (VsyncEventData) for each late frame.
    private val loop = object : Runnable {
        override fun run() {
            if (!on) return
            // 16 bytes of header and length, and 48 of content: 64 bytes in one turn.
            if (loopAllocates) sink = ByteArray(48)
            if (--loopLeft > 0) main.postDelayed(this, LOOP_MS) else main.post(stopRun)
        }
    }

    fun letter() {
        if (!on) return
        letters++
        if (letters == LETTERS) main.postDelayed(stopRun, 500)
    }
    fun commit() { if (on) commits++ }
    fun measure() { if (on) measures++ }
    fun layout() { if (on) layouts++ }

    /** Tells the font files apart from the system font, and the bold file from a made-up bold. */
    private fun width(typeface: android.graphics.Typeface) =
        android.graphics.Paint().apply { textSize = 100f; this.typeface = typeface }.measureText("Hamburgefonstiv 0123")

    fun part(marker: View, placeholder: String) {
        if (placeholder.startsWith("meter:none")) BakeNativeRootView.setDefaultFontFamily("Meter Sans")
        if (!placeholder.startsWith("meter:") || placeholder == name || placeholder.startsWith("meter:none")) return
        if (on) stop()
        name = placeholder
        view = marker
        main.removeCallbacksAndMessages(null)
        main.postDelayed({ start() }, 1000)
    }

    private fun start() {
        val part = name.split(':')[1]
        letters = 0; commits = 0; draws = 0; measures = 0; layouts = 0
        view?.viewTreeObserver?.addOnDrawListener(drawn)
        val system = width(android.graphics.Typeface.DEFAULT)
        Log.i(TAG, "start $name system=$system w400=${width(BakeTypefaceCache.get(400))} w700=${width(BakeTypefaceCache.get(700))}")
        main.postDelayed(
            stopRun,
            when (part) {
                "empty", "known" -> 30_000L
                "idle" -> 10_000L
                "color", "text" -> 5_000L
                "scroll" -> 8_000L
                else -> 60_000L
            },
        )
        loopLeft = LOOP_FRAMES
        loopAllocates = part == "known"
        if (part == "empty" || part == "known") main.postDelayed(loop, LOOP_MS)
        Debug.startAllocCounting()
        startedAt = SystemClock.uptimeMillis()
        on = true
        bytesAtStart = Debug.getThreadAllocSize()
    }

    private fun stop() {
        if (!on) return
        val bytes = Debug.getThreadAllocSize() - bytesAtStart
        on = false
        Debug.stopAllocCounting()
        main.removeCallbacks(stopRun)
        view?.viewTreeObserver?.removeOnDrawListener(drawn)
        val ms = SystemClock.uptimeMillis() - startedAt
        // R8 removes the write to `sink`, and the array with it, when nothing reads the field.
        if (loopAllocates && sink?.size != 48) Log.e(TAG, "$name: the known array was not allocated")
        val loops = LOOP_FRAMES - loopLeft
        Log.i(
            TAG,
            "$name sdk=${Build.VERSION.SDK_INT} bytes=$bytes letters=$letters commits=$commits frames=$draws " +
                "loops=$loops measures=$measures layouts=$layouts ms=$ms",
        )
    }
}
