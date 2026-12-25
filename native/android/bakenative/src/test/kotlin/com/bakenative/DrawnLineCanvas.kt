package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.text.MeasuredText

/**
 * Keeps where the letters of each line start and end on the screen, for lines of [text] that a view draws itself, from
 * left to right. It takes both from the call that draws them: the size of the paint and the scale of the canvas at that
 * moment. So it does not matter at which size a view draws, and a place that belongs to another size is seen.
 */
internal class DrawnLineCanvas(bitmap: Bitmap, private val text: String) : Canvas(bitmap) {
    class Line(val left: Float, val right: Float)

    val lines = ArrayList<Line>()

    private fun note(start: Int, end: Int, x: Float, paint: Paint) {
        val values = FloatArray(9)
        @Suppress("DEPRECATION")
        matrix.getValues(values)
        val scale = values[Matrix.MSCALE_X]
        val left = values[Matrix.MTRANS_X] + scale * x
        lines += Line(left, left + scale * paint.getRunAdvance(text, start, end, start, end, false, end))
    }

    override fun drawText(text: String, x: Float, y: Float, paint: Paint) {
        note(0, text.length, x, paint)
        super.drawText(text, x, y, paint)
    }

    override fun drawTextRun(
        text: MeasuredText, start: Int, end: Int, contextStart: Int, contextEnd: Int, x: Float, y: Float,
        isRtl: Boolean, paint: Paint,
    ) {
        note(start, end, x, paint)
        super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
    }
}
