package com.bakenative

import android.os.Debug
import android.os.Looper
import android.os.SystemClock
import android.util.Log

/**
 * COUNTERS, never to land and never to be timed: where the texts of the page `text-wrapped-update` or `text-wrapped-mount` run
 * through a place, how often, on which thread and when. A text of these pages starts with its number, `R0123`; 100 of them are
 * one update. Other texts, such as a word alone, count for the update that was seen last. `count.mjs` of the kit reads the lines.
 */
internal object Q444Count {
    private class Place(val hundred: Int, val name: String, val thread: String) {
        var runs = 0
        var tookNs = 0L
        var firstCpu = 0L
        var lastCpu = 0L
        var firstWall = 0L
        var lastWall = 0L
    }

    private val places = ArrayList<Place>()
    private var hundred = -1
    private var lastHit = 0L

    init {
        Thread({
            while (true) {
                Thread.sleep(300)
                synchronized(places) { if (SystemClock.elapsedRealtimeNanos() - lastHit > 1_000_000_000L) print() }
            }
        }, "q444-count").apply { isDaemon = true }.start()
    }

    /** One run through [name] for [text]. [tookNs]: the CPU time of the planted work in it. */
    fun hit(name: String, text: String, tookNs: Long = 0L) = synchronized(places) {
        val number = if (text.length > 5 && text[0] == 'R' && text[5] == ' ') text.substring(1, 5).toIntOrNull() else null
        if (number != null && number / 100 != hundred) {
            print()
            hundred = number / 100
        }
        val main = Looper.myLooper() == Looper.getMainLooper()
        val thread = if (main) "main" else Thread.currentThread().name.replace(' ', '_')
        val place = places.firstOrNull { it.name == name && it.thread == thread } ?: Place(hundred, name, thread).also { places.add(it) }
        // The clock that /proc/<pid>/task/<tid>/schedstat shows for this thread.
        val cpu = Debug.threadCpuTimeNanos()
        lastHit = SystemClock.elapsedRealtimeNanos()
        if (place.runs++ == 0) {
            place.firstCpu = cpu - tookNs
            place.firstWall = lastHit - tookNs
        }
        place.tookNs += tookNs
        place.lastCpu = cpu
        place.lastWall = lastHit
    }

    /** The two time stamps of `firstCommitMs`. */
    fun mount(from: Long, to: Long) {
        Log.i("Q444", "mount from=$from to=$to thread=${if (Looper.myLooper() == Looper.getMainLooper()) "main" else "other"}")
    }

    private fun print() {
        for (p in places) {
            Log.i(
                "Q444",
                "hundred=${p.hundred} place=${p.name} thread=${p.thread} runs=${p.runs} tookNs=${p.tookNs} " +
                    "cpu=${p.firstCpu}..${p.lastCpu} wall=${p.firstWall}..${p.lastWall}",
            )
        }
        places.clear()
    }
}
