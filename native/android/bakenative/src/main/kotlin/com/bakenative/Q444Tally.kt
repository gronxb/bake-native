package com.bakenative

import android.graphics.Canvas
import android.graphics.Paint
import android.os.Handler
import android.os.Looper
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.Log
import com.bakenative.newer.Text29

/**
 * COUNTERS, never to land and never timed: what the texts of the pages `text-wrapped-mount` and `text-wrapped-update` ask of
 * Android. Plain integers without a clock or a lock. A hit from another thread is only counted as `other`, and then the rest is
 * no result. The names `R0123` of 100 texts have the same first two digits: on the update page those are one update. Only these
 * two characters are read, once for each measured text, and a word that is measured alone counts for the update before it.
 *
 * measure: calls of measureFace. layout: StaticLayouts, while measuring and while drawing. width: widths that a paint or Layout
 * adds up. line: lines that are shaped to be kept (MeasuredText). draw: drawings of a view, drawn: texts drawn to the canvas.
 * Android keeps the words it has shaped, so none of these is the number of words that were really shaped again.
 *
 * Kept: the totals at the two stamps of firstCommitMs, after the 1,000th drawing of a view, and before each update. They are
 * written when nothing was drawn for 1.5 s.
 */
internal object Q444Tally {
    private const val NAMES = "measure,layout,width,line,draw,drawn,other"
    private const val KINDS = 7
    private const val MOUNTED = 1000

    private val totals = IntArray(KINDS)
    private val marks = ArrayList<Pair<String, IntArray>>()
    private var hundred = 0
    private val mainThread = Looper.getMainLooper().thread
    private val main = Handler(Looper.getMainLooper())
    private val print = Runnable {
        val all = marks + ("rest" to totals.clone())
        Log.i("Q444", "tally $NAMES: " + all.joinToString(" ") { (name, counts) -> name + "=" + counts.joinToString(",") })
    }

    private fun add(kind: Int) {
        if (Thread.currentThread() === mainThread) totals[kind]++ else totals[KINDS - 1]++
    }

    fun stamp(name: String) {
        marks.add(name to totals.clone())
    }

    fun measured(text: String) {
        if (text.length > 5 && text[0] == 'R') {
            val now = (text[1] - '0') * 10 + (text[2] - '0')
            if (now != hundred) {
                hundred = now
                stamp("h$now")
            }
        }
        add(0)
    }

    fun layout(source: CharSequence, start: Int, end: Int, paint: TextPaint, width: Int): StaticLayout.Builder {
        add(1)
        return StaticLayout.Builder.obtain(source, start, end, paint, width)
    }

    fun <T : Paint> width(paint: T): T {
        add(2)
        return paint
    }

    fun desiredWidth(source: CharSequence, paint: TextPaint): Float {
        add(2)
        return Layout.getDesiredWidth(source, paint)
    }

    fun text29Shaped(): Text29 {
        add(3)
        return Text29
    }

    fun drawing() = add(4)

    fun drawn(canvas: Canvas): Canvas {
        add(5)
        return canvas
    }

    fun text29Drawn(): Text29 {
        add(5)
        return Text29
    }

    fun drew() {
        if (totals[4] == MOUNTED) stamp("drawn$MOUNTED")
        main.removeCallbacks(print)
        main.postDelayed(print, 1500)
    }
}
