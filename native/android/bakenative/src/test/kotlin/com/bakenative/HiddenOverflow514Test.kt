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
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

/**
 * Ink can reach past the snapped box (#514): a line can be up to one device pixel wider than the box,
 * and a letter such as "f" can be wider than its advance. Chromium draws all of it. With
 * `overflow: hidden` it draws none of it and changes nothing inside the box. This covers the label
 * itself, not the clip of a parent.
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

    private fun label(phrase: String, size: Float, hidden: Boolean = false) = BakeText(RuntimeEnvironment.getApplication()).apply {
        applyVisual(
            bgArgb = Color.TRANSPARENT, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f,
            borderArgb = 0, opacity = 1f, overflowClip = hidden, elevationPx = 0f,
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
    fun visibleOverflowDrawsTheInkPastTheBox() = check(hidden = false)

    @Test
    fun hiddenOverflowCutsAtTheSnappedEdge() = check(hidden = true)

    @Test
    fun visibleOverflowDrawsAccentsAndDescenders() = checkTopAndBottom(hidden = false)

    @Test
    fun hiddenOverflowCutsAccentsAndDescenders() = checkTopAndBottom(hidden = true)

    /** The same text with 20 px of padding above and below has all of its ink inside the box. */
    private fun checkTopAndBottom(hidden: Boolean) {
        fun pixels(padding: Int, hidden: Boolean): IntArray {
            val view = BakeText(RuntimeEnvironment.getApplication())
            view.applyVisual(
                bgArgb = Color.TRANSPARENT, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f,
                borderArgb = 0, opacity = 1f, overflowClip = hidden, elevationPx = 0f,
            )
            view.applyText(
                str = "\u00c5\u00c9\u1ebe wraps\ngjpq\u00c7", argb = Color.BLACK, fontSizePx = 20f, weight = 400,
                maxLines = 0, textAlign = 0, lineHeightPx = 12f,
                insetTopPx = padding.toFloat(), insetBottomPx = padding.toFloat(),
            )
            view.applyFrame(0, 0, 200, 24 + 2 * padding)
            val bitmap = Bitmap.createBitmap(200, 64, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            view.draw(Canvas(bitmap).apply { translate(0f, 20f - padding) })
            return IntArray(200 * 64) { Color.red(bitmap.getPixel(it % 200, it / 200)) }
        }
        val wanted = pixels(20, hidden = false)
        val shown = pixels(0, hidden)
        assertTrue("no ink above", wanted.indices.any { it / 200 < 20 && wanted[it] < 224 })
        assertTrue("no ink below", wanted.indices.any { it / 200 >= 44 && wanted[it] < 224 })
        val wrong = wanted.indices.count {
            abs(shown[it] - if (hidden && it / 200 !in 20 until 44) 255 else wanted[it]) > 24
        }
        assertEquals(0, wrong)
    }

    private fun check(hidden: Boolean) {
        val wrong = mutableListOf<String>()
        var reached = 0
        for (word in listOf("break", "half", "all\u2014", "bar\u2588")) {
            val phrase = "after a forced $word"
            val (size, advance) = (0 until 512).map { 16f + it / 128f }.map { size ->
                size to label(phrase, size).paint.getRunAdvance(phrase, 0, phrase.length, 0, phrase.length, false, phrase.length)
            }.first { (_, advance) -> advance - floor(advance) in 0.8f..0.97f }
            val columns = ceil(advance).toInt() + 4
            val box = floor(advance).toInt()
            val wanted = secondLine(label(phrase, size), 300, columns)
            val shown = secondLine(label(phrase, size, hidden), box, columns)
            val ink = wanted.indices.count { it % columns >= box && wanted[it] < 224 }
            val different = wanted.indices.count {
                abs(shown[it] - if (hidden && it % columns >= box) 255 else wanted[it]) > 24
            }
            println("UNCOVERED514 android hidden=$hidden $word ink-past-the-box=$ink wrong=$different")
            reached += ink
            if (different > 0) wrong += word
        }
        assertTrue("no ink reaches past the box, so this proves nothing", reached > 0)
        assertEquals(emptyList<String>(), wrong)
    }
}
