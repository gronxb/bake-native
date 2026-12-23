package com.bakenative.newer

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.text.MeasuredText
import android.text.TextPaint
import androidx.annotation.RequiresApi

/**
 * Text calls of Android 10. A shaped line is a [MeasuredText]; the text classes hold it as `Any`, so that
 * nothing they contain, and nothing R8 makes of them, names a class that Android 9 does not have.
 * Every class of this package follows that rule: see consumer-rules.pro and tools/check-android-dex.ts.
 */
@RequiresApi(29)
internal object Text29 {
    @Suppress("DEPRECATION") // The boolean overload also works on API 29-32.
    @JvmStatic
    fun shape(chars: CharArray, paint: TextPaint): Any = MeasuredText.Builder(chars)
        .setComputeHyphenation(false)
        .setComputeLayout(true)
        .appendStyleRun(paint, chars.size, false)
        .build()

    @JvmStatic
    fun width(line: Any, end: Int): Float = (line as MeasuredText).getWidth(0, end)

    @JvmStatic
    fun draw(canvas: Canvas, line: Any, end: Int, x: Float, y: Float, paint: TextPaint) {
        canvas.drawTextRun(line as MeasuredText, 0, end, 0, end, x, y, false, paint)
    }

    /** The top of a line through the text, from the baseline. */
    @JvmStatic
    fun strikePosition(paint: Paint): Float = paint.strikeThruPosition

    /** A font may give no thickness for it (0): then the one of its underline. */
    @JvmStatic
    fun strikeThickness(paint: Paint): Float =
        paint.strikeThruThickness.let { if (it > 0f) it else paint.underlineThickness }
}
