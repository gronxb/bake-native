package com.bakenative

import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.TextPaint
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/** The words of `TextLayoutSizeTest`, with the text library of the device. Android 9 has one of its own (#514). */
class WordInItsOwnBoxDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun parityFont() = File(instrumentation.targetContext.cacheDir, "word-in-its-own-box.ttf").also { font ->
        instrumentation.context.assets.open("BakeParitySans-Regular.ttf").use { from ->
            font.outputStream().use { from.copyTo(it) }
        }
    }

    /** Android 9 rounds to the nearest 1/256 px, so the widths stay below the same bound. */
    @Test
    fun theWidthAtTheLayoutSizeIsWithinAndroidsRoundingOfTheRealOne() {
        val paint = TextPaint().apply {
            placeLettersExactly()
            typeface = Typeface.createFromFile(parityFont())
        }
        val scale = BakeTextLineBreaker.LAYOUT_SCALE.toFloat()
        assertEquals("", WidthAtTheLayoutSize.latin(paint, scale))
        assertEquals("a wrong layout size", "", WidthAtTheLayoutSize.wrongSizeNotRejected(paint, scale))
    }

    private fun useParityFont() {
        BakeTypefaceCache.registerFont("Word In Its Own Box", parityFont())
        BakeTypefaceCache.setDefaultFamily("Word In Its Own Box")
    }

    @Test
    fun aWordInABoxOfItsOwnWidthStaysWhole() {
        useParityFont()
        assertEquals("", WordsInTheirOwnBox.cut())
    }

    /** The longest word twice, in a box as wide as the word: the two lines that are drawn. */
    @Test
    fun theLongestWordIsDrawnWholeInItsOwnBox() {
        useParityFont()
        val word = "extraordinary"
        val wrong = ArrayList<String>()
        instrumentation.runOnMainSync {
            for (dpi in listOf(160, 320, 420, 480)) {
                val target = instrumentation.targetContext
                val context = target.createConfigurationContext(
                    Configuration(target.resources.configuration).apply { densityDpi = dpi },
                )
                val density = dpi / 160f
                for (size in 10..40) {
                    val packed = BakeTextMeasurer(density).measure(word, size.toFloat(), 400, 0, -1f)
                    val width = Float.fromBits((packed ushr 32).toInt()) * density
                    val frame = ceil(width).toInt()
                    val view = BakeText(context)
                    view.applyText(
                        str = "$word $word", argb = Color.BLACK, fontSizePx = size * density, weight = 400, maxLines = 0,
                        textAlign = 0, insetRightPx = frame - width,
                    )
                    view.applyFrame(0, 0, frame, (size * density * 4).toInt())
                    view.drawBakeText(Canvas(Bitmap.createBitmap(frame, view.height, Bitmap.Config.ARGB_8888)))
                    val layout = view.staticLayout
                    val lines = (0 until (layout?.lineCount ?: 0)).map {
                        layout!!.text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trim()
                    }
                    if (lines != listOf(word, word)) wrong += "$size dp at $density: $lines"
                }
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
