package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RenderNode
import android.graphics.Typeface
import kotlin.math.ceil

/**
 * The text code of a change against the code before it (the files Old...A), in one process and one R8 run,
 * in alternating pairs. The control compares two copies of the old code: it shows what the method itself adds.
 *
 * Limits, set before the first run: every "change" median is at most 3 %. A row whose control range is wider than
 * 3 points, or whose control median is more than 1 % from zero, cannot answer.
 */
object TextBench {
    private const val PAIRS = 60
    private const val LOW_RANK = 22
    private const val VIEWS = 100
    private const val SAMPLE_NS = 15_000_000L
    private const val LATIN = "The quick order was packed at nine and left the shop before noon, so it should arrive " +
        "tomorrow. If nobody is at home, the driver leaves it with a neighbour and writes a short note. "
    private const val KOREAN = "주문하신 상품은 오전 아홉 시에 포장되어 정오 전에 출발했으며 내일 도착할 예정입니다. " +
        "댁에 아무도 계시지 않으면 기사님이 이웃에게 맡기고 짧은 메모를 남깁니다. "

    private var next = 0
    private var sink = 0L

    private fun paragraphs(base: String, count: Int) = Array(count) { "${100000 + next++} " + base.repeat(3).take(400) }
    private fun labels(count: Int, korean: Boolean = false) =
        Array(count) { if (korean) "주문 ${100000 + next++} 배송 완료" else "Order ${100000 + next++} shipped" }

    /** One arm: the time in ns for `count` items. */
    private fun interface Arm { fun run(count: Int): Long }

    @JvmStatic
    fun report(context: Context, print: (String) -> Unit) {
        // Control first: when it fails, the other rows say nothing.
        for (name in listOf("control", "change")) {
            measuring(name, print)
            drawing(name, context, print)
        }
        print("BENCH done $sink")
    }

    private fun measuring(name: String, print: (String) -> Unit) {
        val face = Typeface.DEFAULT
        val new = BakeTextMeasurer(2.75f)
        val oldA = OldMeasurerA(2.75f)
        val oldB = OldMeasurerB(2.75f)
        fun rows(row: String, width: Float, texts: (Int) -> Array<String>) = compare(
            name, row, 5000, print,
            { n -> val t = texts(n); time { for (s in t) sink += new.measureFace(s, 16f, face, 0, width) } },
            { n -> val t = texts(n); time { for (s in t) sink += oldA.measureFace(s, 16f, face, 0, width) } },
            { n -> val t = texts(n); time { for (s in t) sink += oldB.measureFace(s, 16f, face, 0, width) } },
        )
        for ((language, base) in listOf("latin" to LATIN, "korean" to KOREAN)) {
            rows("measure paragraph $language, one line", -1f) { paragraphs(base, it) }
            rows("measure paragraph $language, 320 dp", 320f) { paragraphs(base, it) }
        }
        rows("measure label, not cached", 320f) { labels(it) }
        // Fewer than the 128 lines that the cache holds.
        val known = labels(64)
        rows("measure label, cached", 320f) { n -> Array(n) { known[it % known.size] } }
    }

    private fun drawing(name: String, context: Context, print: (String) -> Unit) {
        val lines = BakeTextLines()
        val views = List(VIEWS) { BakeText(context).apply { measuredLines = lines } }
        val node = RenderNode("bench").apply { setPosition(0, 0, 880, 2400) }
        val new = Draw { view, canvas -> view.drawBakeText(canvas) }
        val oldA = Draw { view, canvas -> view.drawBakeTextOldA(canvas) }
        val oldB = Draw { view, canvas -> view.drawBakeTextOldB(canvas) }
        fun set(view: BakeText, text: String) {
            view.applyText(text, Color.BLACK, 44f, 400, 0, 0)
            view.layout(0, 0, 880, 2400)
        }

        for ((language, base) in listOf("latin" to LATIN, "korean" to KOREAN)) {
            fun arm(draw: Draw) = Arm { n ->
                paragraphs(base, n).forEachIndexed { i, text ->
                    set(views[i], text)
                    // The core has measured the text already, and the view shares those lines.
                    lines.line(text, views[i].paint)
                    oldLinesA.line(text, views[i].paint)
                    oldLinesB.line(text, views[i].paint)
                }
                recorded(node) { canvas -> time { for (i in 0 until n) draw.draw(views[i], canvas) } }
                    .also { for (i in 0 until n) check(views[i].staticLayout!!.lineCount > 1) }
            }
            compare(name, "lay out + draw paragraph $language", VIEWS, print, arm(new), arm(oldA), arm(oldB))
        }

        /** Drawn again, with its line shaped and fitted: only the drawing. */
        fun single(draw: Draw) = Arm { n ->
            val texts = labels(VIEWS)
            for (i in views.indices) set(views[i], texts[i])
            recorded(node) { canvas -> for (view in views) draw.draw(view, canvas) }
            for (view in views) check(view.directLine != null)
            recorded(node) { canvas -> time { for (i in 0 until n) draw.draw(views[i % VIEWS], canvas) } }
        }
        compare(name, "draw single line", 5000, print, single(new), single(oldA), single(oldB))

        /** A recycled list row with six new labels: set, measure and record each. Not a frame time. */
        val measurer = BakeTextMeasurer(2.75f)
        val measurerA = OldMeasurerA(2.75f)
        val measurerB = OldMeasurerB(2.75f)
        val face = Typeface.DEFAULT
        // As in the app: a view draws the lines that the measuring shaped.
        for (view in views) view.measuredLines = measurer.lines
        oldLinesA = measurerA.lines
        oldLinesB = measurerB.lines
        fun row(draw: Draw, korean: Boolean, measure: (String) -> Long) = Arm { n ->
            val texts = labels(n * 6, korean)
            var time = 0L
            for (start in 0 until n) {
                time += recorded(node) { canvas ->
                    time {
                        for (i in 0 until 6) {
                            val text = texts[start * 6 + i]
                            sink += measure(text)
                            set(views[i], text)
                            draw.draw(views[i], canvas)
                        }
                    }
                }
            }
            time
        }
        for (korean in listOf(false, true)) compare(
            name, "scroll: list row of 6 labels " + if (korean) "korean" else "latin", 2000, print,
            row(new, korean) { measurer.measureFace(it, 16f, face, 0, 320f) },
            row(oldA, korean) { measurerA.measureFace(it, 16f, face, 0, 320f) },
            row(oldB, korean) { measurerB.measureFace(it, 16f, face, 0, 320f) },
        )
    }

    private fun interface Draw { fun draw(view: BakeText, canvas: Canvas) }

    private inline fun time(block: () -> Unit): Long {
        val start = System.nanoTime()
        block()
        return System.nanoTime() - start
    }

    private inline fun <T> recorded(node: RenderNode, block: (Canvas) -> T): T {
        val canvas = node.beginRecording()
        try {
            return block(canvas)
        } finally {
            node.endRecording()
        }
    }

    private fun compare(name: String, row: String, most: Int, print: (String) -> Unit, new: Arm, oldA: Arm, oldB: Arm) {
        var each = 1L
        repeat(30) { for (arm in listOf(new, oldA, oldB)) each = arm.run(100) / 100 }
        val count = (SAMPLE_NS / each.coerceAtLeast(1)).toInt().coerceIn(20, most)
        val x = if (name == "change") new else oldB
        val old = ArrayList<Double>()
        val differences = List(PAIRS) { pair ->
            val a: Long
            val b: Long
            if (pair % 2 == 0) { a = x.run(count); b = oldA.run(count) } else { b = oldA.run(count); a = x.run(count) }
            old += b / 1000.0 / count
            100.0 * (a - b) / b
        }.sorted()
        // The 22nd smallest to the 22nd largest of 60: by the binomial distribution, at least 95 % of
        // such ranges hold the true median, whatever the shape of the differences.
        print(
            "BENCH %-7s %-38s pairs=%d n=%d old=%.3fus median=%+.2f%% range95=%+.2f..%+.2f%%".format(
                name, row, PAIRS, count, median(old.sorted()), median(differences),
                differences[LOW_RANK - 1], differences[PAIRS - LOW_RANK],
            ),
        )
    }

    private fun median(sorted: List<Double>) = ((sorted.size - 1) / 2.0).let { (sorted[it.toInt()] + sorted[ceil(it).toInt()]) / 2 }
}
