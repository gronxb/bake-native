package com.bakenative

import android.os.Build
import android.text.StaticLayout
import android.text.TextPaint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.util.ReflectionHelpers

/**
 * A text is measured and drawn with letters of 64 times its size, so each drawing changes the size of the paint and scales the canvas.
 * The number of these calls is fixed: it does not grow with the length of a text or with the number of lines that a host keeps (#514).
 * A view that is only moved is not drawn again: `OneLineLabelDeviceTest`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "w411dp-h891dp-420dpi",
    shadows = [ShadowCountedLayouts::class, ShadowCountedWidths::class],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextDrawCallsTest {
    /** Text layouts, widths and shaped lines, changes and metrics of the paint, texts on the canvas, other calls of the canvas. */
    private data class Calls(val layouts: Int, val widths: Int, val paint: Int, val texts: Int, val canvas: Int)

    private val host = countedHost()
    private val asked = Asked().also { countPaintOf(host.measurer, it) }

    /** What [page] asks for when it is measured, first drawn, and drawn again. */
    private fun calls(page: TextOnAPage): List<Calls> {
        countPaintOf(page.view, asked)
        val canvas = CountingCanvas(page.pixels, asked)
        fun now() = Calls(
            ShadowCountedLayouts.built, asked.widths + ShadowCountedWidths.asked + host.measurer.lines.shapeCount,
            asked.paint, asked.texts, asked.canvas,
        )
        fun during(work: () -> Unit): Calls {
            val before = now()
            work()
            val after = now()
            return Calls(
                after.layouts - before.layouts, after.widths - before.widths, after.paint - before.paint,
                after.texts - before.texts, after.canvas - before.canvas,
            )
        }
        val measured = during(page::measure)
        page.mount()
        return listOf(measured, during { page.draw(canvas) }, during { page.draw(canvas) })
    }

    // Before Android 10 no shaped line is kept, so the first drawing measures again.
    private val again = if (Build.VERSION.SDK_INT < 29) 1 else 0
    private val label = listOf(
        Calls(layouts = 0, widths = 3, paint = 27, texts = 0, canvas = 0),
        Calls(layouts = 0, widths = again, paint = 5, texts = 1, canvas = 4),
        Calls(layouts = 0, widths = 0, paint = 3, texts = 1, canvas = 4),
    )

    @Test
    fun aLabelHasAFixedNumberOfCalls() = assertEquals(label, calls(TextOnAPage(host, CountedText.LABEL, 1, maxLines = 1)))

    @Test
    fun aLongerLabelHasNoMoreCalls() {
        val long = "b".repeat(300) + " " + "k".repeat(300)
        assertEquals(label, calls(TextOnAPage(host, CountedText.LABEL, 2, text = long, maxLines = 1)))
    }

    @Test
    fun keptLinesAddNoCalls() {
        for (at in 100 until 300) TextOnAPage(host, CountedText.LABEL, at).measure()
        assertEquals(label, calls(TextOnAPage(host, CountedText.LABEL, 3, maxLines = 1)))
    }

    /** From 5 words on 2 lines to 10 words on 4: only the number of drawn lines, and of words to measure, may differ. */
    @Test
    fun aWrappedTextHasAFixedNumberOfCalls() {
        for (at in 60..65) {
            val page = TextOnAPage(host, CountedText.WRAPPED, at)
            val (_, first, second) = calls(page)
            val lines = checkNotNull(page.view.staticLayout).lineCount
            assertEquals("$at", Calls(layouts = 1, widths = 2 * again, paint = 8, texts = lines, canvas = 2), first)
            assertEquals("$at", Calls(layouts = 0, widths = 0, paint = 1, texts = lines, canvas = 2), second)
        }
    }

    /** Android uses the builders of text layouts again. One that another test class left has no shadow of ours, and is counted too. */
    @Test
    fun aLayoutOfABuilderFromAnotherTestClassIsCounted() {
        fun obtain() = StaticLayout.Builder.obtain("a", 0, 1, TextPaint(), 100)
        val left = obtain()
        left.build()
        assertSame("SETUP: Android uses this builder again", left, obtain())
        left.build()
        // Where Robolectric keeps the shadow of an object. Without one it is a plain object.
        val shadow = ReflectionHelpers.getField<Any>(left, "__robo_data__")
        ReflectionHelpers.setField(left, "__robo_data__", Any())
        try {
            val (measured, first) = calls(TextOnAPage(host, CountedText.WRAPPED, 60))
            assertEquals("measure and first drawing", listOf(1, 1), listOf(measured.layouts, first.layouts))
        } finally {
            // The next test class gets this builder too.
            ReflectionHelpers.setField(left, "__robo_data__", shadow)
        }
    }
}
