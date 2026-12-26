package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Drawing a text with an underline and a line-through costs no byte beyond Android's own `drawRect` for each of them.
 * The answer of the core comes in one number. Here it is a constant, so nothing but the drawing is counted.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextDecorationAllocationTest {
    private enum class Drawn { PLAIN_AND_ANDROID_RECTS, LINED, LINED_AND_ONE_OBJECT }

    @get:Rule val font: TestRule = parityFont()

    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()
    private val native = BakeDecorationLines.rule
    private var questions = 0

    @Before
    fun answerWithAConstant() {
        BakeDecorationLines.rule = BakeDecorationLines.Rule { _, _, _, _, _ ->
            questions++
            (25L shl 40) or (14L shl 16) or 2L
        }
    }

    @After
    fun askTheCoreAgain() {
        BakeDecorationLines.rule = native
    }

    private fun bytesOf1000Draws(text: String, lines: Int, drawn: Drawn): Long {
        val canvas = Canvas(Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888))
        val paint = Paint().apply { color = Color.BLACK }
        val plain = drawn == Drawn.PLAIN_AND_ANDROID_RECTS
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyFrame(0, 0, W, H)
        view.applyTextExtras(PARITY_FONT, FONT_SYNTHESIS_ALL, "")
        view.applyText(text, Color.BLACK, 20f, 400, 0, 0, textDecoration = if (plain) 0 else 3)
        fun draw(count: Int) {
            var i = 0
            while (i < count) {
                view.draw(canvas)
                var rects = if (plain) 2 * lines else 0
                while (rects-- > 0) canvas.drawRect(0f, 14f, 30f, 16f, paint)
                if (drawn == Drawn.LINED_AND_ONE_OBJECT) kept = Any()
                i++
            }
        }
        repeat(10) { draw(1_000) }
        questions = 0
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val start = bean.currentThreadAllocatedBytes
            draw(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - start)
        }
        assertEquals("questions to the core", if (plain) 0 else 5_000 * lines, questions)
        return lowest
    }

    private fun check(name: String, text: String, lines: Int) {
        val android = bytesOf1000Draws(text, lines, Drawn.PLAIN_AND_ANDROID_RECTS)
        val ours = bytesOf1000Draws(text, lines, Drawn.LINED)
        val more = bytesOf1000Draws(text, lines, Drawn.LINED_AND_ONE_OBJECT)
        val measured = "1000 draws: plain text and Android's rects $android B, lined text $ours B, and one object $more B"
        println("$name, $measured")
        assertEquals("Our code adds bytes, $measured", android, ours)
        assertTrue("One object of 16 B in each draw must be seen, $measured", more >= ours + 16_000)
    }

    @Test
    fun oneLineAddsNoAllocation() = check("one line", "HH", 1)

    @Test
    fun twoLinesAddNoAllocation() = check("two lines", "HH\nHH", 2)

    private companion object {
        const val W = 300
        const val H = 100
    }
}
