package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RenderNode

/**
 * The paragraph rows of TextBench, for one build of the library: arms.mjs starts several apps in turn, each with its
 * own build, and compares them. So no copy of the code is measured, and every app is built and compiled the same way.
 * Prints the median time of one paragraph for each row. All apps get the same texts in the same order.
 */
object TextArms {
    private const val SAMPLES = 15
    private const val VIEWS = 100
    private const val WARM = 30
    private const val WIDTH = 880
    private const val LATIN = "The quick order was packed at nine and left the shop before noon, so it should arrive " +
        "tomorrow. If nobody is at home, the driver leaves it with a neighbour and writes a short note. "
    private const val KOREAN = "주문하신 상품은 오전 아홉 시에 포장되어 정오 전에 출발했으며 내일 도착할 예정입니다. " +
        "댁에 아무도 계시지 않으면 기사님이 이웃에게 맡기고 짧은 메모를 남깁니다. "

    private var next = 0
    private var sink = 0L

    private class Row(val name: String, val run: () -> Long) { val samples = ArrayList<Long>() }

    @JvmStatic
    fun report(context: Context, print: (String) -> Unit) {
        val lines = BakeTextLines()
        val views = List(VIEWS) { BakeText(context).apply { measuredLines = lines } }
        val node = RenderNode("bench").apply { setPosition(0, 0, WIDTH, 2400) }

        fun texts(base: String) = Array(VIEWS) { "${100000 + next++} " + base.repeat(3).take(400) }

        /** New texts. The core has measured them already, and the views share those lines. */
        fun prepare(base: String) = texts(base).forEachIndexed { i, text ->
            views[i].applyText(text, Color.BLACK, 44f, 400, 0, 0)
            views[i].layout(0, 0, WIDTH, 2400)
            lines.line(text, views[i].paint)
        }

        fun draw(canvas: Canvas) {
            for (view in views) view.drawBakeText(canvas)
        }

        val rows = listOf("latin" to LATIN, "korean" to KOREAN).flatMap { (language, base) ->
            listOf(
                Row("layout+draw $language") {
                    prepare(base)
                    recorded(node) { canvas -> time { draw(canvas) } }
                },
                Row("layout $language") {
                    prepare(base)
                    time { for (view in views) sink += view.ensureLayout(WIDTH).lineCount }
                },
                Row("draw $language") {
                    prepare(base)
                    recorded(node) { canvas -> draw(canvas) }
                    recorded(node) { canvas -> time { draw(canvas) } }
                },
            )
        }
        repeat(WARM) { for (row in rows) row.run() }
        repeat(SAMPLES) { for (row in rows) row.samples += row.run() }
        for (row in rows) print("ARM ${row.name} = ${row.samples.sorted()[SAMPLES / 2] / 1000.0 / VIEWS}")
        for ((language, base) in listOf("latin" to LATIN, "korean" to KOREAN)) {
            prepare(base)
            val text = views[0].textValue
            print("TEXT $language: ${text.length} characters, ${text.split(' ').size} words, ${views[0].ensureLayout(WIDTH).lineCount} lines")
        }
        print("ARM done $sink")
    }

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
}
