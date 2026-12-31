package com.bakenative

import android.text.TextPaint
import java.util.concurrent.FutureTask
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Which texts are measured part by part, and how often Android is asked (#1086). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeTextAdvanceTest {
    /** Counts the questions for a width. */
    private class CountingPaint : TextPaint() {
        val asked = ArrayList<String>()

        override fun getRunAdvance(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, isRtl: Boolean, offset: Int,
        ): Float {
            asked += "run"
            return super.getRunAdvance(text, start, end, contextStart, contextEnd, isRtl, offset)
        }

        override fun getTextWidths(text: CharSequence, start: Int, end: Int, widths: FloatArray): Int {
            asked += "widths"
            return super.getTextWidths(text, start, end, widths)
        }

        override fun measureText(text: String, start: Int, end: Int): Float {
            asked += "measure"
            return super.measureText(text, start, end)
        }
    }

    @Test
    fun aLongRtlRunDoesNotReplaceEitherThreadsShortLabelBuffer() {
        val long = "א".repeat(1_000_000)
        val tasks = List(2) {
            FutureTask {
                val paint = object : TextPaint() {
                    lateinit var buffer: FloatArray

                    override fun getTextWidths(text: CharSequence, start: Int, end: Int, widths: FloatArray): Int {
                        buffer = widths
                        if (text !== long) return super.getTextWidths(text, start, end, widths)
                        widths.fill(1f, 0, end - start)
                        return end - start
                    }
                }
                fun measure(text: String) = paint.drawnAdvance(text, 0, text.length)
                val hebrew = measure("שלום")
                val mixed = measure("a שלום b")
                val before = paint.buffer
                assertEquals(long.length.toFloat(), measure(long), 0f)
                assertEquals(hebrew, measure("שלום"), 0f)
                assertEquals(mixed, measure("a שלום b"), 0f)
                before to paint.buffer
            }.also { Thread(it).start() }
        }
        val buffers = tasks.map { it.get() }
        assertNotSame(buffers[0].second, buffers[1].second)
        assertEquals(buffers.map { it.first.size }, buffers.map { it.second.size })
        for ((before, after) in buffers) assertSame(before, after)
    }

    private fun asked(text: String): List<String> {
        val paint = CountingPaint().apply { textSize = 40f }
        BakeTextLineBreaker.widestLinePx(text, paint, null, null)
        return paint.asked
    }

    @Test
    fun aTextWithoutRightToLeftLettersIsMeasuredOnce() {
        val texts = listOf("A label", "한국어 문장", "日本語", "e\u0301", "a \ud83d\ude00", "a\u200Eb")
        assertEquals(texts.associateWith { listOf("run") }, texts.associateWith(::asked))
    }

    @Test
    fun aTextWithRightToLeftLettersIsMeasuredOnceToo() {
        val texts = listOf("שלום", "a שלום b", "مرحبا")
        assertEquals(texts.associateWith { listOf("widths") }, texts.associateWith(::asked))
    }

    /** For every character that Unicode, as Java knows it, draws from right to left or that turns the text around. */
    @Test
    fun everyRightToLeftCharacterIsFound() {
        val turning = setOf(
            Character.DIRECTIONALITY_RIGHT_TO_LEFT, Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC,
            Character.DIRECTIONALITY_ARABIC_NUMBER, Character.DIRECTIONALITY_RIGHT_TO_LEFT_EMBEDDING,
            Character.DIRECTIONALITY_RIGHT_TO_LEFT_OVERRIDE, Character.DIRECTIONALITY_RIGHT_TO_LEFT_ISOLATE,
        )
        val missed = (0..0x10ffff).filter { it !in 0xd800..0xdfff && Character.getDirectionality(it) in turning }.filterNot {
            val text = "a" + String(Character.toChars(it))
            text.canRunFromRightToLeft(0, text.length)
        }
        assertEquals(emptyList<String>(), missed.map { Integer.toHexString(it) })
    }

    @Test
    fun onlyTheAskedPartCounts() {
        assertEquals(listOf(false, true, false), listOf(0 to 2, 0 to 3, 3 to 5).map { (start, end) ->
            "a שb ".canRunFromRightToLeft(start, end)
        })
    }
}
