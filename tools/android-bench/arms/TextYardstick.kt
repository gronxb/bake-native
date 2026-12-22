package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Picture
import android.graphics.Typeface
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.TextView

/**
 * BakeNative's text against plain Android's, for the same new texts, size and width, in one app. The code before the
 * change does not run on Android 9, so this is the scale there: the ratio on API 28 is held against the ratio on API 34.
 * Each time covers everything from the text to the recorded drawing. Recorded into a Picture, which both versions have.
 */
object TextYardstick {
    private const val SAMPLES = 15
    private const val WARM = 30
    private const val COUNT = 100
    private const val WIDTH = 880
    private const val HEIGHT = 2400
    private const val SIZE = 44f
    private const val LATIN = "The quick order was packed at nine and left the shop before noon, so it should arrive " +
        "tomorrow. If nobody is at home, the driver leaves it with a neighbour and writes a short note. "
    private const val KOREAN = "주문하신 상품은 오전 아홉 시에 포장되어 정오 전에 출발했으며 내일 도착할 예정입니다. " +
        "댁에 아무도 계시지 않으면 기사님이 이웃에게 맡기고 짧은 메모를 남깁니다. "

    private var next = 0
    private var sink = 0L

    private class Way(val name: String, val lines: () -> Int, val run: (Array<String>, Canvas) -> Unit) { val samples = ArrayList<Long>() }

    @JvmStatic
    fun report(context: Context, print: (String) -> Unit) {
        // A density of 2.75 makes 16 dp the 44 px, and 320 dp the 880 px, of the plain ones.
        val measurer = BakeTextMeasurer(2.75f)
        val views = List(COUNT) { BakeText(context).apply { measuredLines = measurer.lines } }
        val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG).apply { textSize = SIZE; color = Color.BLACK }
        val plain = List(COUNT) {
            TextView(context).apply {
                setTextSize(TypedValue.COMPLEX_UNIT_PX, SIZE)
                setTextColor(Color.BLACK)
                // They have no parent to give them these, and setText reads them once there is a layout.
                layoutParams = ViewGroup.LayoutParams(WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT)
            }
        }
        val exactly = View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY)
        val free = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        var layoutLines = 0

        fun ways() = listOf(
            Way("bakenative", { views[0].ensureLayout(WIDTH).lineCount }) { texts, canvas ->
                for (i in texts.indices) {
                    sink += measurer.measureFace(texts[i], 16f, Typeface.DEFAULT, 0, 320f)
                    views[i].applyText(texts[i], Color.BLACK, SIZE, 400, 0, 0)
                    views[i].layout(0, 0, WIDTH, HEIGHT)
                    views[i].drawBakeText(canvas)
                }
            },
            Way("StaticLayout", { layoutLines }) { texts, canvas ->
                for (text in texts) {
                    val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, WIDTH).build()
                    layout.draw(canvas)
                    layoutLines = layout.lineCount
                }
            },
            Way("TextView", { plain[0].lineCount }) { texts, canvas ->
                for (i in texts.indices) {
                    plain[i].text = texts[i]
                    plain[i].measure(exactly, free)
                    plain[i].layout(0, 0, WIDTH, plain[i].measuredHeight)
                    plain[i].draw(canvas)
                }
            },
        )
        val rows = listOf<Pair<String, (Int) -> String>>(
            "paragraph latin" to { n -> "$n " + LATIN.repeat(3).take(400) },
            "paragraph korean" to { n -> "$n " + KOREAN.repeat(3).take(400) },
            "label latin" to { n -> "Order $n shipped" },
            "label korean" to { n -> "주문 $n 배송 완료" },
        )
        val picture = Picture()
        for ((row, text) in rows) {
            val ways = ways()
            repeat(WARM + SAMPLES) { round ->
                for (way in if (round % 2 == 0) ways else ways.reversed()) {
                    val texts = Array(COUNT) { text(100000 + next++) }
                    val canvas = picture.beginRecording(WIDTH, HEIGHT)
                    val start = System.nanoTime()
                    way.run(texts, canvas)
                    val taken = System.nanoTime() - start
                    picture.endRecording()
                    if (round >= WARM) way.samples += taken
                }
            }
            for (way in ways) print("ARM $row/${way.name} = ${way.samples.sorted()[SAMPLES / 2] / 1000.0 / COUNT}")
            print("TEXT $row: lines " + ways.joinToString { "${it.name} ${it.lines()}" })
        }
        print("ARM done $sink")
    }
}
