package com.bakenative

import android.os.Debug
import android.util.Log

/**
 * A QUESTION, never to land and never a row: does the planted time of `4deee2e52` show in the CPU time of the main thread?
 * One build has the three modes, so no two builds are compared. `setprop log.tag.Q444Mode <level>` before the start chooses:
 * INFO plants nothing, DEBUG plants in every update as `4deee2e52` does, VERBOSE plants in the even updates only.
 * An update of the page `text-wrapped-update` is 100 texts whose names `R0123` have the same hundred. For each update it keeps the
 * CPU time of the main thread at its first text, the time that was planted, and the time of a fixed piece of work before the first
 * text and before the last one: that is the speed of the core. It writes one line, at the last text of update 60.
 */
internal object Q444Switch {
    private const val LAST = 60
    private const val STEPS = 20_000

    private val mode = when {
        Log.isLoggable("Q444Mode", Log.VERBOSE) -> "even"
        Log.isLoggable("Q444Mode", Log.DEBUG) -> "every"
        else -> "none"
    }
    private val startNs = LongArray(LAST + 1)
    private val plantedNs = LongArray(LAST + 1)
    private val firstNs = LongArray(LAST + 1)
    private val lastNs = LongArray(LAST + 1)
    private var update = -1
    private var texts = 0
    private var lastText = false

    @Volatile
    private var kept = 1L

    /** At the head of each measured text: whether the planted work runs for it. */
    fun atText(text: String): Boolean {
        val number = if (text.length > 5 && text[0] == 'R' && text[5] == ' ') text.substring(1, 5).toInt() else return false
        val now = number / 100
        if (now > LAST) return false
        if (now != update) {
            update = now
            texts = 0
            startNs[now] = Debug.threadCpuTimeNanos()
            firstNs[now] = fixedWork()
        }
        lastText = ++texts == 100
        return mode == "every" || (mode == "even" && now % 2 == 0)
    }

    fun spent(ns: Long) {
        plantedNs[update] += ns
    }

    fun afterText() {
        if (!lastText) return
        lastText = false
        lastNs[update] = fixedWork()
        if (update != LAST) return
        val updates = (1..LAST).joinToString(" ") { "${startNs[it]},${plantedNs[it]},${firstNs[it]},${lastNs[it]}" }
        Log.i("Q444", "switch mode=$mode updates=$updates")
    }

    /** CPU time of the same steps each time. */
    private fun fixedWork(): Long {
        val from = Debug.threadCpuTimeNanos()
        var x = kept
        repeat(STEPS) {
            x = x xor (x shl 13)
            x = x xor (x ushr 7)
            x = x xor (x shl 17)
        }
        kept = x
        return Debug.threadCpuTimeNanos() - from
    }
}
