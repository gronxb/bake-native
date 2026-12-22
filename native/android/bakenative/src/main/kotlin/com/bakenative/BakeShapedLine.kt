package com.bakenative

import android.graphics.Canvas
import android.graphics.text.MeasuredText
import android.text.TextPaint
import androidx.annotation.RequiresApi

/**
 * The only calls into [MeasuredText], which Android 9 does not have. They stay out of the text classes,
 * so that Android 9 never loads or verifies them: there, text is measured and drawn through the paint.
 */
@RequiresApi(29)
internal object BakeShapedLine {
    @Suppress("DEPRECATION") // The boolean overload also works on API 29-32.
    @JvmStatic
    fun shape(chars: CharArray, paint: TextPaint): MeasuredText = MeasuredText.Builder(chars)
        .setComputeHyphenation(false)
        .setComputeLayout(true)
        .appendStyleRun(paint, chars.size, false)
        .build()

    @JvmStatic
    fun width(line: MeasuredText, end: Int): Float = line.getWidth(0, end)

    @JvmStatic
    fun draw(canvas: Canvas, line: MeasuredText, end: Int, x: Float, y: Float, paint: TextPaint) {
        canvas.drawTextRun(line, 0, end, 0, end, x, y, false, paint)
    }
}
