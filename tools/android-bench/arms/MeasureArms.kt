package com.bakenative

import android.content.Context
import android.graphics.Color
import android.graphics.RenderNode
import android.graphics.Typeface
import android.os.Debug

/**
 * The rows that TextBench could not answer, for one build of the library: measuring, and the labels of a list row.
 * Every text is made and every recording is opened outside the clock. Prints the garbage collections inside each
 * row's samples and the spread of its samples, to show what makes a row uneven.
 */
object MeasureArms {
    private const val SAMPLES = 31
    private const val WARM = 40
    private const val WIDTH = 880
    private const val LATIN = "The quick order was packed at nine and left the shop before noon, so it should arrive " +
        "tomorrow. If nobody is at home, the driver leaves it with a neighbour and writes a short note. "
    private const val KOREAN = "주문하신 상품은 오전 아홉 시에 포장되어 정오 전에 출발했으며 내일 도착할 예정입니다. " +
        "댁에 아무도 계시지 않으면 기사님이 이웃에게 맡기고 짧은 메모를 남깁니다. "

    private var next = 0
    private var sink = 0L

    /** [prepare] is outside the clock. One sample of [count] items takes at least a tenth of a millisecond. */
    private class Row(val name: String, val count: Int, val prepare: () -> Array<String>, val run: (Array<String>) -> Unit) {
        val samples = ArrayList<Long>()
        var collections = 0L
    }

    @JvmStatic
    fun report(context: Context, print: (String) -> Unit) {
        val measurer = BakeTextMeasurer(2.75f)
        val face = Typeface.DEFAULT
        fun measured(width: Float): (Array<String>) -> Unit = { texts -> for (text in texts) sink += measurer.measureFace(text, 16f, face, 0, width) }
        fun paragraphs(base: String) = Array(100) { "${100000 + next++} " + base.repeat(3).take(400) }
        fun labels(count: Int, korean: Boolean) =
            Array(count) { if (korean) "주문 ${100000 + next++} 배송 완료" else "Order ${100000 + next++} shipped" }
        // Fewer than the 128 lines that the cache holds. Measured again in each prepare, because other rows push them out.
        val known = labels(64, korean = false)
        val views = List(300) { BakeText(context).apply { measuredLines = measurer.lines } }
        val node = RenderNode("bench").apply { setPosition(0, 0, WIDTH, 2400) }

        val rows = listOf(
            Row("measure latin, one line", 100, { paragraphs(LATIN) }, measured(-1f)),
            Row("measure latin, 320 dp", 100, { paragraphs(LATIN) }, measured(320f)),
            Row("measure korean, one line", 100, { paragraphs(KOREAN) }, measured(-1f)),
            Row("measure korean, 320 dp", 100, { paragraphs(KOREAN) }, measured(320f)),
            Row("measure label, not cached", 300, { labels(300, korean = false) }, measured(320f)),
            Row("measure label, cached", 6400, { measured(320f)(known); Array(6400) { known[it % known.size] } }, measured(320f)),
        ) + listOf(false, true).map { korean ->
            // The labels of 50 list rows: set, measured and drawn, in one recording.
            Row("list labels " + if (korean) "korean" else "latin", 300, { labels(300, korean) }) { texts ->
                val canvas = node.beginRecording()
                try {
                    for (i in texts.indices) {
                        sink += measurer.measureFace(texts[i], 16f, face, 0, 320f)
                        views[i].applyText(texts[i], Color.BLACK, 44f, 400, 0, 0)
                        views[i].layout(0, 0, WIDTH, 2400)
                        views[i].drawBakeText(canvas)
                    }
                } finally {
                    node.endRecording()
                }
            }
        }
        repeat(WARM + SAMPLES) { round ->
            for (row in rows) {
                val texts = row.prepare()
                val before = collections()
                val start = System.nanoTime()
                row.run(texts)
                val taken = System.nanoTime() - start
                if (round < WARM) continue
                row.samples += taken
                row.collections += collections() - before
            }
        }
        for (row in rows) {
            val sorted = row.samples.sorted()
            fun at(rank: Int) = sorted[rank] / 1000.0 / row.count
            print("ARM ${row.name} = ${at(SAMPLES / 2)}")
            print("SPREAD ${row.name}: ${row.collections} collections in $SAMPLES samples, quarter to three quarters ${at(SAMPLES / 4)}..${at(SAMPLES * 3 / 4)}, sample ${sorted[SAMPLES / 2] / 1000} us")
        }
        print("TEXT 400 characters in a paragraph, 300 labels in a sample")
        print("ARM done $sink")
    }

    private fun collections() = Debug.getRuntimeStat("art.gc.gc-count").toLong()
}
