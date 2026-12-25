package com.bakenative

import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.Log

/**
 * A QUESTION, never to land and never a row: the CPU time of the main thread at the first measured text of each update of the page
 * `text-wrapped-update`, and after the last text of update 60 was drawn. 61 readings, and nothing is counted but these 100 drawings.
 * The names `R0123` of the 100 texts of one update have the same first two digits: only these two characters are read.
 * The line is written 2 s after the last drawing.
 */
internal object Q444Clock {
    private const val LAST = 60
    private const val TEXTS = 100

    private val startNs = LongArray(LAST + 2)
    private var update = 0
    private var drawn = 0

    fun measured(text: String) {
        if (text.length <= 5 || text[0] != 'R') return
        val now = (text[1] - '0') * 10 + (text[2] - '0')
        if (now == update || now > LAST) return
        update = now
        startNs[now] = Debug.threadCpuTimeNanos()
    }

    fun drew() {
        if (update != LAST || ++drawn != TEXTS) return
        startNs[LAST + 1] = Debug.threadCpuTimeNanos()
        Handler(Looper.getMainLooper()).postDelayed({ Log.i("Q444", "clock " + startNs.drop(1).joinToString(",")) }, 2000)
    }
}
