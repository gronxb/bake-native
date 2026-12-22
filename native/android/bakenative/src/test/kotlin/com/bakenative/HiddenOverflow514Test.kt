package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.ceil
import kotlin.math.floor

/**
 * A line can be up to one device pixel wider than its snapped box (#514). `overflow: hidden` on the
 * label must not cut the ink there. Ink outside the advance of the line is not part of this rule.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HiddenOverflow514Test {
    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", font)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() {
        BakeTypefaceCache.setDefaultFamily(null)
    }

    private fun label(phrase: String, size: Float) = BakeText(RuntimeEnvironment.getApplication()).apply {
        applyVisual(
            bgArgb = Color.TRANSPARENT, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f,
            borderArgb = 0, opacity = 1f, overflowClip = true, elevationPx = 0f,
        )
        applyText(
            str = "wraps\n$phrase", argb = Color.BLACK, fontSizePx = size, weight = 400, maxLines = 0,
            textAlign = 0, lineHeightPx = 24f,
        )
    }

    /** Gray pixels of the second line. The bitmap is wider than a narrow label, so only the label clips. */
    private fun secondLine(view: BakeText, boxWidth: Int, columns: Int): IntArray {
        view.applyFrame(0, 0, boxWidth, 48)
        val bitmap = Bitmap.createBitmap(columns, 48, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        view.draw(Canvas(bitmap))
        return IntArray(columns * 24) { Color.red(bitmap.getPixel(it % columns, 24 + it / columns)) }
    }

    @Test
    fun hiddenOverflowKeepsTheExtraPixel() {
        val cut = mutableListOf<String>()
        var reached = 0
        for (word in listOf("break", "half", "all\u2014", "bar\u2588")) {
            val phrase = "after a forced $word"
            val (size, advance) = (0 until 512).map { 16f + it / 128f }.map { size ->
                size to label(phrase, size).paint.getRunAdvance(phrase, 0, phrase.length, 0, phrase.length, false, phrase.length)
            }.first { (_, advance) -> advance - floor(advance) in 0.8f..0.97f }
            val columns = ceil(advance).toInt()
            val box = floor(advance).toInt()
            val wanted = secondLine(label(phrase, size), 300, columns)
            val pixels = secondLine(label(phrase, size), box, columns)
            val lastWord = wanted.indices.filter { it % columns in columns * 4 / 5 until box && wanted[it] < 160 }
            assertTrue("$word: the wide label shows no last word", lastWord.size > 10)
            assertTrue("$word: the last word is lost", lastWord.count { pixels[it] < 200 } * 4 >= lastWord.size * 3)
            val ink = wanted.indices.filter { it % columns >= box && wanted[it] < 224 }
            val lost = ink.count { pixels[it] - wanted[it] > 24 }
            println("UNCOVERED514 android hidden $word ink-in-extra-pixel=${ink.size} cut=$lost")
            reached += ink.size
            if (lost > 0) cut += word
        }
        assertTrue("no ink reaches the extra pixel, so this proves nothing", reached > 0)
        assertEquals(emptyList<String>(), cut)
    }
}
