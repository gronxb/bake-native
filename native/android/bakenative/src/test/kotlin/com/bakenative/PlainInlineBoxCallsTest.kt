package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.MaskFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathEffect
import android.graphics.RectF
import android.graphics.Shader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** The calls that change a paint, of all paints together. Each still reaches Android's own code. */
@Implements(Paint::class)
class CountedPaint {
    @RealObject private lateinit var real: Paint

    private fun <T : Any> count(setter: String, type: Class<T>, value: T?) {
        changes[setter] = (changes[setter] ?: 0) + 1
        Shadow.directlyOn<Any?, Paint>(real, Paint::class.java, setter, ClassParameter.from(type, value))
    }

    @Implementation fun setColor(color: Int) = count("setColor", Int::class.java, color)

    @Implementation fun setStyle(style: Paint.Style) = count("setStyle", Paint.Style::class.java, style)

    @Implementation fun setStrokeWidth(width: Float) = count("setStrokeWidth", Float::class.java, width)

    @Implementation fun setStrokeCap(cap: Paint.Cap) = count("setStrokeCap", Paint.Cap::class.java, cap)

    @Implementation fun setShader(shader: Shader?): Shader? {
        count("setShader", Shader::class.java, shader)
        return shader
    }

    @Implementation fun setPathEffect(effect: PathEffect?): PathEffect? {
        count("setPathEffect", PathEffect::class.java, effect)
        return effect
    }

    @Implementation fun setMaskFilter(filter: MaskFilter?): MaskFilter? {
        count("setMaskFilter", MaskFilter::class.java, filter)
        return filter
    }

    companion object {
        val changes = sortedMapOf<String, Int>()
    }
}

/**
 * What an update of many boxes in a text asks of Android, when they have no border and no rounded corner: one color for
 * each box, and one rectangle with the calls that put it in its place.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], shadows = [CountedPaint::class])
@GraphicsMode(GraphicsMode.Mode.LEGACY)
class PlainInlineBoxCallsTest {
    private class CountedCanvas : Canvas(Bitmap.createBitmap(200, 400, Bitmap.Config.ARGB_8888)) {
        val calls = sortedMapOf<String, Int>()

        private fun count(name: String) {
            calls[name] = (calls[name] ?: 0) + 1
        }

        override fun save(): Int = count("save").let { super.save() }
        override fun restoreToCount(saveCount: Int) = count("restoreToCount").let { super.restoreToCount(saveCount) }
        override fun translate(dx: Float, dy: Float) = count("translate").let { super.translate(dx, dy) }
        override fun clipPath(path: Path): Boolean = count("clipPath").let { super.clipPath(path) }
        override fun clipRect(left: Float, top: Float, right: Float, bottom: Float): Boolean =
            count("clipRect").let { super.clipRect(left, top, right, bottom) }
        override fun drawRect(left: Float, top: Float, right: Float, bottom: Float, paint: Paint) = count("drawRect")
        override fun drawRect(rect: RectF, paint: Paint) = count("drawRect")
        override fun drawRoundRect(rect: RectF, rx: Float, ry: Float, paint: Paint) = count("drawRoundRect")
        override fun drawPath(path: Path, paint: Paint) = count("drawPath")
    }

    /** The paint changes and the canvas calls of one update that is drawn, after a first one. */
    private fun update(boxes: PlainInlineBoxes): Pair<Map<String, Int>, Map<String, Int>> {
        boxes.commit(0)
        boxes.text.drawInlineBoxes(CountedCanvas())
        assertEquals("SETUP: every box is prepared", PLAIN_BOXES, boxes.text.preparedInlineBoxes.size)
        CountedPaint.changes.clear()
        val canvas = CountedCanvas()
        boxes.commit(1)
        boxes.text.drawInlineBoxes(canvas)
        return CountedPaint.changes.toMap() to canvas.calls
    }

    @Test
    fun anUpdateSetsOneColorAndDrawsOneRectangleForEachBox() {
        val (paint, canvas) = update(PlainInlineBoxes())
        println("BOXCOUNT paint $paint")
        println("BOXCOUNT canvas $canvas")
        val (borderPaint, borderCanvas) = update(PlainInlineBoxes(borderPx = 1))
        assertTrue("SETUP: the paint of a border must be seen, $borderPaint", borderPaint.values.sum() > paint.values.sum())
        assertTrue("SETUP: the drawing of a border must be seen, $borderCanvas", borderCanvas.values.sum() > canvas.values.sum())
        assertEquals(mapOf("setColor" to PLAIN_BOXES), paint)
        assertEquals(
            listOf("drawRect", "restoreToCount", "save", "translate").associateWith { PLAIN_BOXES }, canvas,
        )
    }

    @Test
    fun drawingAgainWithoutAChangeSetsNoPaint() {
        val boxes = PlainInlineBoxes()
        update(boxes)
        CountedPaint.changes.clear()
        boxes.text.drawInlineBoxes(CountedCanvas())
        assertEquals(emptyMap<String, Int>(), CountedPaint.changes.toMap())
    }
}
