package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.TextPaint
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * The first draw of 100 titles that are cut, at three box widths. It has no limit on the time: `adb logcat -s TextOnDevice`
 * has each round. It uses no name that is new with the cut at a letter, so the same file runs on the code before it.
 *
 * `-e titles 105` draws five titles more in the same time: a slowdown of 5 % that a comparison has to see.
 */
class TextCutTitlesTimeDeviceTest {
    @get:Rule val device = TextOnDevice()

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", device.font("BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun view(text: String, width: Int): BakeText {
        val view = BakeText(device.context)
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = 16f, weight = 400, maxLines = 1, textAlign = 0,
            textOverflow = 5, lineHeightPx = 24f,
        )
        view.applyFrame(0, 0, width, 24)
        return view
    }

    /** Counts the questions about a width. Text layouts, and what they ask for themselves, are not in it. */
    private class CountingPaint(from: TextPaint) : TextPaint(from) {
        init {
            // `Paint(from)` has it only as native state.
            typeface = from.typeface
        }

        var questions = 0

        override fun getRunAdvance(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, isRtl: Boolean, offset: Int,
        ): Float {
            questions++
            return super.getRunAdvance(text, start, end, contextStart, contextEnd, isRtl, offset)
        }

        override fun getOffsetForAdvance(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, isRtl: Boolean, advance: Float,
        ): Int {
            questions++
            return super.getOffsetForAdvance(text, start, end, contextStart, contextEnd, isRtl, advance)
        }
    }

    @Test
    fun aHundredCutTitlesAreDrawnAtThreeWidths() {
        val count = InstrumentationRegistry.getArguments().getString("titles")?.toInt() ?: 100
        val canvas = Canvas(Bitmap.createBitmap(300, 24, Bitmap.Config.ARGB_8888))
        repeat(ROUNDS) { round ->
            // Each width comes first, second and last equally often.
            for (turn in WIDTHS.indices) {
                val width = WIDTHS[(round + turn) % WIDTHS.size]
                // Other texts in each round and width, so that no cache of Android has their letters' places.
                val titles = List(count) { view("Title $round-$width-$it of the product list that is far too long for its row", width) }
                val start = System.nanoTime()
                for (title in titles) title.drawBakeText(canvas)
                val micros = (System.nanoTime() - start) / 1000
                device.say("titles=$count width=$width round=$round us=$micros")
                for (title in titles) assertTrue("cut", title.isCut())
            }
        }
        // After the last timed round, so that it changes none of them.
        for (width in WIDTHS) {
            var questions = 0
            val titles = List(count) { view("Title 0-$it of the product list that is far too long for its row", width) }
            for (title in titles) {
                val paint = CountingPaint(title.paint)
                BakeText::class.java.getDeclaredField("paint").apply { isAccessible = true }.set(title, paint)
                title.drawBakeText(canvas)
                questions += paint.questions
            }
            device.say("titles=$count width=$width cut=${titles.count { it.isCut() }} widths=$questions")
        }
    }

    private fun BakeText.isCut() = checkNotNull(staticLayout).text.contains('\u2026')

    private companion object {
        /** The first ten are left out: the code is not compiled yet. */
        const val ROUNDS = 60
        val WIDTHS = listOf(40, 120, 300)
    }
}
