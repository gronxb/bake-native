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
 * Android, on the main thread. The names `R0123` of 100 texts have the same hundred: on the update page that is one update.
 * A word that is measured alone counts for the hundred that was seen last. It writes one line when nothing was drawn for 1.5 s,
 * and for the mount one with the sums at the end of the first drawing of the last text.
 *
 * measure: calls of measureFace for a whole text, word: for another one. layout: StaticLayouts. width: widths that a paint or
 * Layout adds up. line: lines that are shaped to be kept (MeasuredText). draw: drawings of a view, drawn: texts drawn to the canvas.
 * Android keeps the words it has shaped, so none of these is the number of words that were really shaped again.
 */
internal object Q444Tally {
    private val NAMES = listOf("measure", "word", "layout", "width", "line", "draw", "drawn")
    private const val HUNDREDS = 100
    private const val MOUNTED = 1000

    private val counts = Array(NAMES.size) { IntArray(HUNDREDS) }
    private val shown = BooleanArray(HUNDREDS * 100)
    private var texts = 0
    private var hundred = 0
    private val main = Handler(Looper.getMainLooper())
    private val print = Runnable {
        val used = (0 until HUNDREDS).filter { h -> counts.any { it[h] > 0 } }
        Log.i("Q444", "tally end ${NAMES.joinToString(",")}: " + used.joinToString(" ") { h -> "$h=" + counts.joinToString(",") { it[h].toString() } })
    }

    private fun add(kind: Int) {
        if (Looper.myLooper() == Looper.getMainLooper()) counts[kind][hundred]++
    }

    private fun number(text: String): Int =
        if (text.length > 5 && text[0] == 'R' && text[5] == ' ') text.substring(1, 5).toIntOrNull() ?: -1 else -1

    fun measured(text: String) {
        val number = number(text)
        if (number >= 0) hundred = number / 100
        add(if (number >= 0) 0 else 1)
    }

    fun layout(source: CharSequence, start: Int, end: Int, paint: TextPaint, width: Int): StaticLayout.Builder {
        add(2)
        return StaticLayout.Builder.obtain(source, start, end, paint, width)
    }

    fun <T : Paint> width(paint: T): T = paint.also { add(3) }

    fun desiredWidth(source: CharSequence, paint: TextPaint): Float {
        add(3)
        return Layout.getDesiredWidth(source, paint)
    }

    fun text29Shaped() = Text29.also { add(4) }

    fun drawing(text: String) {
        val number = number(text)
        if (number >= 0) hundred = number / 100
        add(5)
    }

    fun drawn(canvas: Canvas): Canvas = canvas.also { add(6) }

    fun text29Drawn() = Text29.also { add(6) }

    fun drew(text: String) {
        val number = number(text)
        if (number >= 0 && !shown[number]) {
            shown[number] = true
            if (++texts == MOUNTED) {
                Log.i("Q444", "tally first ${NAMES.joinToString(",")}: 0=" + counts.joinToString(",") { it.sum().toString() })
            }
        }
        main.removeCallbacks(print)
        main.postDelayed(print, 1500)
    }
}
