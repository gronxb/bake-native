package com.bakenative

import android.graphics.Typeface
import android.text.TextPaint
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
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
        assertEquals("", WidthAtTheLayoutSize.latin(paint, BakeTextLineBreaker.LAYOUT_SCALE.toFloat()))
    }

    @Test
    fun aWordInABoxOfItsOwnWidthStaysWhole() {
        val font = parityFont()
        BakeTypefaceCache.registerFont("Word In Its Own Box", font)
        BakeTypefaceCache.setDefaultFamily("Word In Its Own Box")
        assertEquals("", WordsInTheirOwnBox.cut())
    }
}
