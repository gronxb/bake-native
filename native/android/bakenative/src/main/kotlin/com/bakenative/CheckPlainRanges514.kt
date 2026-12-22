package com.bakenative

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.nio.ByteBuffer
import java.nio.ByteOrder

// Validation launch only. Compare against the real #441 slice painter, at matching
// positions, including when a line break separates a kern or ligature candidate.
internal fun checkPlainRanges514(context: Context) {
    val reused = BakeText(context)
    val d = reused.density
    val width = (240 * d).toInt()
    val height = (176 * d).toInt()
    val empty = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    fun draw(view: BakeText): Bitmap {
        view.layout(0, 0, width, height)
        return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
    }
    fun compare(
        parts: List<String>,
        rtl: Boolean = false,
        tracking: Float = 0f,
        size: Float = 16f,
        weight: Int = 400,
    ) {
        val text = parts.joinToString("")
        val reference = BakeText(context)
        val bytes = ByteBuffer.allocate(64 * parts.size).order(ByteOrder.nativeOrder())
        var start = 0
        val fragments = parts.mapIndexed { line, part ->
            val end = start + part.length
            val at = 64 * line
            val y = 24f + line * 30f
            val flags = (1 shl 18) or (if (rtl) 1 shl 16 else 0)
            bytes.putInt(at, 12)
            bytes.putInt(at + 4, flags)
            bytes.putFloat(at + 16, 8f)
            bytes.putFloat(at + 32, y)
            bytes.putInt(at + 52, start)
            bytes.putInt(at + 56, end)
            bytes.putInt(at + 60, line)
            BakeInlineTextFragment(
                8f, y - size, 200f, 30f, 0, rtl, false, y, size, 4f, start, end, line,
            ).also { start = end }
        }
        reference.applyInlinePaint(emptyList(), fragments)
        reference.applyInlineRuns(listOf(BakeInlineRun(text, "", Color.BLACK, size, weight, false, 0, tracking, 30f)))
        reused.setPlainRanges(bytes, 0, parts.size)
        for (view in listOf(reference, reused)) {
            view.applyText(text, Color.BLACK, size * d, weight, 0, 0, direction = if (rtl) 1 else 0,
                lineHeightPx = 30f * d, letterSpacingPx = tracking * d)
        }
        val expected = draw(reference)
        val actual = draw(reused)
        check(!expected.sameAs(empty) && actual.sameAs(expected)) { "range mismatch $parts $weight $tracking" }
        check(reused.dumpLineCount() == parts.size && reused.staticLayout == null)
        check(reused.inlineRuns.isEmpty() && reused.preparedInlineFragments.isEmpty())
        actual.recycle()
        expected.recycle()
    }

    compare(listOf("AV A", "V office f", "fi", "office ", "end"))
    val storage = reused.plainRanges
    compare(listOf("다음 줄 ", "한국어"))
    check(reused.plainRanges === storage)
    compare(listOf("שלום ", "עולם"), rtl = true)
    compare(listOf("AV A", "V office "), tracking = 0.75f)
    compare(listOf("AV A", "V office "), tracking = 0.75f, size = 20f, weight = 700)
    reused.applyText("", Color.BLACK, 16f * d, 400, 0, 0)
    check(reused.dumpLineCount() == 0 && reused.plainCount == 0)
    val blank = draw(reused)
    check(blank.sameAs(empty))
    blank.recycle()
    empty.recycle()

    // The initial short line never needs a range array or StaticLayout.
    val short = BakeText(context)
    val bytes = ByteBuffer.allocate(64).order(ByteOrder.nativeOrder())
    bytes.putInt(4, (1 shl 18) or (1 shl 19))
    short.setPlainRanges(bytes, 0, 1)
    val base = BakeText(context)
    for (view in listOf(base, short)) view.applyText("office AV", Color.BLACK, 16f * d, 400, 0, 0)
    val direct = draw(short)
    val expected = draw(base)
    check(direct.sameAs(expected))
    check(short.dumpLineCount() == 1 && short.plainRanges == null && short.staticLayout == null)
    direct.recycle()
    expected.recycle()
}
